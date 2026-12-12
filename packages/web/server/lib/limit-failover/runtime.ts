import { randomUUID } from 'node:crypto';
import { z } from 'zod';

import {
  classifyFailure,
  FALLBACK_FORGET_MS,
  FALLBACK_RETURN_MS,
  isLimitErrorType,
  parseModelChain,
  reportSchema,
} from './policy.js';
import type { FailoverModel, LimitReport } from './policy.js';
import type { Application, ExpressFactory, Request } from '../shared/http-contracts.js';

export type LimitFailoverAnnouncement = {
  kind: 'account';
  sessionId: string;
  providerId: string;
  fromAccount: string | null;
  toAccount: string;
  borrowed: boolean;
} | {
  kind: 'model';
  sessionId: string;
  providerId: string;
  modelId: string;
  toProviderId: string;
  toModelId: string;
  /** What moved the session: a usage limit, or any other failure OpenCode gave up on. */
  reason: 'limit' | 'error';
} | {
  kind: 'model-return';
  sessionId: string;
  providerId: string;
  modelId: string;
  toProviderId: string;
  toModelId: string;
};

export type LimitFailoverDecision =
  | { action: 'none'; exhausted?: true }
  | { action: 'retry' }
  | { action: 'use-credential'; credentialID: string; resetAt: number; ticket: string }
  | { action: 'switch-model'; model: FailoverModel; ticket: string };

export interface LimitFailoverDependencies {
  fsPromises: typeof import('node:fs/promises');
  path: typeof import('node:path');
  instanceDir: string;
  readSettings: () => Promise<StoredFailoverSettings | null>;
  authorizeRequest: (req: Request) => boolean;
  broadcastUiEvent?: (event: { type: 'openchamber:limit-failover'; properties: LimitFailoverAnnouncement }) => void;
  now?: () => number;
}

export interface StoredFailoverSettings {
  accountSwitchProviders?: unknown;
  fallbackModels?: unknown;
  fallbackModel?: unknown;
  fallbackVariant?: unknown;
}

interface FailoverEpisode {
  at: number;
  /** The model the session came from and may return to. */
  original: FailoverModel;
  /** The model the latest switch left, for the duplicate guard. */
  left: FailoverModel;
  /** The switch decision that recorded the episode, while its outcome is unknown. */
  ticketID?: string | undefined;
}

interface SwitchTicket {
  sessionID: string;
  credentialID: string | null;
  announcement: LimitFailoverAnnouncement | null;
  release: () => void;
}

interface FailoverReturnProbe {
  sessionID: string;
  providerID: string;
  modelID: string;
}

const settleSchema = z.object({ ticket: z.string().min(1), applied: z.boolean(), borrowed: z.boolean().default(false) });

const PLUGIN_ID = 'openchamber-limit-failover';
const ROUTE = '/api/openchamber/limit-failover';

const SWITCH_GRACE_MS = 60_000;
const ACCOUNT_LEASE_MS = 20_000;

const PLUGIN_PACKAGE_JSON = `${JSON.stringify({
  name: PLUGIN_ID,
  version: '0.0.0',
  private: true,
  type: 'module',
  exports: { '.': './index.js' },
}, null, 2)}\n`;

export const LIMIT_FAILOVER_PLUGIN_HELPERS = `const LIMIT_FAILOVER_ROUTE = ${JSON.stringify(ROUTE)}
const ACCOUNT_LEASE_MS = ${ACCOUNT_LEASE_MS}
// Accounts of the OpenCode Console: its providers reach one gateway over HTTP with the account's secret in a header.
const CONSOLE_INTEGRATION_ID = "opencode"
const GO_PROVIDER_ID = "opencode-go"
const CONSOLE_DEFAULT_SERVER = "https://opencode.ai/console"
const CONSOLE_RETIRED_SERVER = "https://console.opencode.ai"
const CONSOLE_WORKSPACE_HEADER = "x-opencode-org-id"

// Location-scoped reads answer { location, data }.
const failoverAccounts = async (ctx, providerID) => {
  const provider = (await ctx.provider.get({ providerID }).catch(() => undefined))?.data
  const integrationID = provider?.integrationID ?? providerID
  const integration = (await ctx.integration.get({ integrationID }).catch(() => undefined))?.data
  const active = await ctx.integration.connection.active(integrationID).catch(() => undefined)
  // Go keys saved before a Console account took Go over stay under Go's own integration, and open the same gateway.
  const strandedGoKeys = integrationID === CONSOLE_INTEGRATION_ID && providerID === GO_PROVIDER_ID
    ? (await ctx.integration.get({ integrationID: GO_PROVIDER_ID }).catch(() => undefined))?.data?.connections ?? []
    : []
  const connections = [...(integration?.connections ?? []), ...strandedGoKeys].filter((connection) => connection.type === "credential")
  return {
    integrationID,
    active,
    connections,
    credentials: connections.map((connection) => ({ id: connection.id, label: connection.label })),
    activeCredentialID: active?.type === "credential" ? active.id : undefined,
  }
}

// A borrowed account lasts until the active account's limit resets, or until the user makes another one active.
const borrowedAccount = (borrowedAccounts, providerID, activeCredentialID) => {
  const borrowed = borrowedAccounts.get(providerID)
  if (borrowed && borrowed.primaryID === activeCredentialID && borrowed.until > Date.now()) return borrowed
  borrowedAccounts.delete(providerID)
  return undefined
}

// The Console a credential belongs to, as OpenCode's console-access.ts reads it.
const consoleServer = (value) => {
  const server = typeof value.metadata?.server === "string" ? value.metadata.server : CONSOLE_DEFAULT_SERVER
  return server === CONSOLE_RETIRED_SERVER || server.startsWith(CONSOLE_RETIRED_SERVER + "/")
    ? CONSOLE_DEFAULT_SERVER + server.slice(CONSOLE_RETIRED_SERVER.length)
    : server
}

// What a request needs to go out as the borrowed account: each account's secret, and proof that both belong to
// one Console, so a secret never reaches a server its account did not sign in to.
const borrowedSecrets = async (ctx, accounts, credentialID) => {
  const resolve = (connection) => connection && ctx.integration.connection.resolve(connection).catch(() => undefined)
  const [from, to] = await Promise.all([
    resolve(accounts.active),
    resolve(accounts.connections.find((connection) => connection.id === credentialID)),
  ])
  const secret = (value) => (value?.type === "key" ? value.key : value?.type === "oauth" ? value.access : undefined)
  if (!secret(from) || !secret(to) || consoleServer(from) !== consoleServer(to)) return undefined
  const workspace = (value) => (typeof value.metadata?.orgID === "string" && value.metadata.orgID ? value.metadata.orgID : undefined)
  return { from: secret(from), to: secret(to), fromWorkspace: workspace(from), toWorkspace: workspace(to) }
}

// OpenCode builds every request with the active account. This puts the borrowed account's secret where the
// active one's stands in the headers, so the active account never changes.
const borrowCredentials = async (ctx, borrowedAccounts, event) => {
  const providerID = event.model.providerID
  if (!borrowedAccounts.has(providerID)) return
  const accounts = await failoverAccounts(ctx, providerID)
  const borrowed = borrowedAccount(borrowedAccounts, providerID, accounts.activeCredentialID)
  const secrets = borrowed && await borrowedSecrets(ctx, accounts, borrowed.credentialID)
  if (!secrets) return
  for (const [name, value] of [...event.request.headers]) {
    if (value.includes(secrets.from)) event.request.headers.set(name, value.replaceAll(secrets.from, secrets.to))
    // The Console's config pins the active account's workspace in a header, and refuses a credential of another
    // workspace sent with it.
    else if (value === secrets.fromWorkspace) event.request.headers.delete(name)
  }
  // The request names the borrowed account's workspace the way the Console's config would for it: an account
  // signed in to a workspace sends it, and one without (a key belongs to one already) sends none.
  if (secrets.toWorkspace) event.request.headers.set(CONSOLE_WORKSPACE_HEADER, secrets.toWorkspace)
}

const failoverSettle = (target, ticket, applied, borrowed = false) => ticket
  ? fetch(target.url + "/settle", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + target.token },
      body: JSON.stringify({ ticket, applied, borrowed }),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => undefined)
  : undefined
`;

export const createLimitFailoverSetupCode = ({ callbackExpr }: { callbackExpr: string }) => `    // Provider id -> { primaryID, credentialID, until }: the account requests borrow while the active one waits
    // out its limit. Kept with the hooks of this plugin instance, so a reloaded plugin starts without either.
    const borrowedAccounts = new Map()
    const borrowingProviders = new Set()
    // Every failed request is reported; the server decides which ones act on.
    await ctx.session.hook("retry", async (event) => {
      const target = (${callbackExpr})
      if (!target) return
      try {
        const sentAt = Date.now()
        const providerID = event.model.providerID
        const accounts = await failoverAccounts(ctx, providerID)
        const borrowed = borrowedAccount(borrowedAccounts, providerID, accounts.activeCredentialID)
        const response = await fetch(target.url, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: "Bearer " + target.token },
          body: JSON.stringify({
            sessionID: event.sessionID,
            providerID,
            modelID: event.model.id,
            error: {
              type: event.error.type,
              message: event.error.message,
              body: event.error.response?.body,
              retryAfterMs: event.error.retryAfterMs,
            },
            proposed: event.decision,
            credentials: accounts.credentials,
            // The account the failed request went out with.
            activeCredentialID: borrowed?.credentialID ?? accounts.activeCredentialID,
          }),
          signal: AbortSignal.timeout(10_000),
        })
        if (!response.ok) return
        const answer = await response.json()
        if (answer.action === "retry") {
          event.decision = { retry: true, delay: 0 }
          return
        }
        if (answer.action !== "use-credential" && answer.action !== "switch-model") {
          // The borrowed account ran out too and nothing is left to move to. Requests go back to the account the user
          // made active, and this one goes out on it once more, so the turn ends with that account's own error.
          // A short throttle is not running out: the borrow stays, and OpenCode retries it on the same account.
          if (borrowed && answer.exhausted) {
            borrowedAccounts.delete(providerID)
            if (!event.decision?.retry) event.decision = { retry: true, delay: 0 }
          }
          return
        }
        // The server announces a move only once it happened, and holds account
        // writes until it hears the outcome, so it hears it either way.
        // A Console account is borrowed; any other is made active, under the server's hold on account writes.
        const borrows = answer.action === "use-credential" && accounts.integrationID === CONSOLE_INTEGRATION_ID
        try {
          // An account another writer made active after the report is fresh: retry on it instead.
          const current = await failoverAccounts(ctx, providerID)
          if (current.activeCredentialID !== accounts.activeCredentialID) {
            await failoverSettle(target, answer.ticket, false)
            event.decision = { retry: true, delay: 0 }
            return
          }
          if (borrows) {
            if (!await borrowedSecrets(ctx, accounts, answer.credentialID)) throw new Error("account cannot be borrowed")
            if (!borrowingProviders.has(providerID)) {
              await ctx.session.hook("http.request", (request) => borrowCredentials(ctx, borrowedAccounts, request), { providerID })
              borrowingProviders.add(providerID)
            }
            borrowedAccounts.set(providerID, {
              primaryID: accounts.activeCredentialID,
              credentialID: answer.credentialID,
              until: borrowed?.until ?? answer.resetAt,
            })
          } else if (answer.action === "use-credential") {
            // Half the lease is left for the write itself, which the lease must outlast.
            if (Date.now() - sentAt >= ACCOUNT_LEASE_MS / 2) throw new Error("account lease running out")
            await ctx.credential.activate({ credentialID: answer.credentialID })
          } else {
            await ctx.session.switchModel({ sessionID: event.sessionID, model: answer.model })
          }
        } catch {
          await failoverSettle(target, answer.ticket, false)
          return
        }
        event.decision = { retry: true, delay: 0 }
        await failoverSettle(target, answer.ticket, true, borrows)
      } catch {
        // OpenCode's own decision stands when the server cannot be reached.
      }
    })
    // A session running on a fallback model asks, with every new message,
    // whether the model it came from may take the session back. The probe is
    // advisory and must not hold the message hostage when the server is slow.
    await ctx.session.hook("chat.message", async (event) => {
      if (!event.model) return
      const target = (${callbackExpr})
      if (!target) return
      try {
        const response = await fetch(target.url + "/return", {
          method: "POST",
          headers: { "content-type": "application/json", authorization: "Bearer " + target.token },
          body: JSON.stringify({
            sessionID: event.sessionID,
            providerID: event.model.providerID,
            modelID: event.model.id,
          }),
          signal: AbortSignal.timeout(2_000),
        })
        if (!response.ok) return
        const answer = await response.json()
        if (answer.action !== "switch-model" || !answer.model) return
        await ctx.session.switchModel({ sessionID: event.sessionID, model: answer.model })
        await failoverSettle(target, answer.ticket, true)
      } catch {
        // The session stays on its current model when the server cannot be reached.
      }
    })`;

const PLUGIN_SOURCE = `${LIMIT_FAILOVER_PLUGIN_HELPERS}
const callback = () => {
  const base = process.env.OPENCHAMBER_AGENT_TOOL_URL
  const token = process.env.OPENCHAMBER_AGENT_TOOL_TOKEN
  if (!base || !token || !URL.canParse(base)) return null
  return { url: new URL(LIMIT_FAILOVER_ROUTE, base).href, token }
}

export default {
  id: ${JSON.stringify(PLUGIN_ID)},
  setup: async (ctx) => {
${createLimitFailoverSetupCode({ callbackExpr: 'callback()' })}
  },
}
`;

export const createLimitFailoverRuntime = ({
  fsPromises,
  path,
  instanceDir,
  readSettings,
  authorizeRequest,
  broadcastUiEvent = () => {},
  now = Date.now,
}: LimitFailoverDependencies) => {
  const pluginDirectory = path.join(instanceDir, 'limit-failover', PLUGIN_ID);

  const exhaustedUntil = new Map<string, number>();
  const switchedAt = new Map<string, number>();
  const settledAt = new Map<string, number>();
  const tickets = new Map<string, SwitchTicket & { openedAt: number }>();
  /** `session:provider/model` -> when that model may serve that session again. */
  const exhaustedModels = new Map<string, number>();
  /** Session id -> the failover episode: when the session fell forward, and the model it came from. */
  const fallbackSince = new Map<string, FailoverEpisode>();

  let accountQueue: Promise<unknown> = Promise.resolve();
  const inAccountQueue = <Result>(run: () => Promise<Result>, holdAfter: (result: Result) => Promise<void> | undefined = () => undefined) => {
    const result = accountQueue.then(run);
    accountQueue = result.then(holdAfter).catch(() => {});
    return result;
  };

  const leases = new Map<string, Promise<void>>();
  const openTicket = (at: number, ticket: Omit<SwitchTicket, 'release'>) => {
    const id = randomUUID();
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = () => {
        clearTimeout(timer);
        leases.delete(id);
        resolve();
      };
      const timer = setTimeout(release, ACCOUNT_LEASE_MS);
      timer.unref?.();
    });
    leases.set(id, held);
    tickets.set(id, { ...ticket, release, openedAt: at });
    return id;
  };

  const forgetOldSettlements = (at: number) => {
    for (const [credentialID, when] of switchedAt) {
      if (when <= at - SWITCH_GRACE_MS) switchedAt.delete(credentialID);
    }
    for (const [key, when] of settledAt) {
      if (when <= at - SWITCH_GRACE_MS) settledAt.delete(key);
    }
    for (const [id, ticket] of tickets) {
      if (ticket.openedAt > at - SWITCH_GRACE_MS) continue;
      ticket.release();
      tickets.delete(id);
    }
    for (const [key, until] of exhaustedModels) {
      if (until <= at) exhaustedModels.delete(key);
    }
    for (const [sessionID, entry] of fallbackSince) {
      if (entry.at <= at - FALLBACK_FORGET_MS) fallbackSince.delete(sessionID);
    }
  };

  const materializePlugin = async (targetDir = instanceDir) => {
    const directory = path.join(targetDir, 'limit-failover', PLUGIN_ID);
    await fsPromises.mkdir(directory, { recursive: true });
    await fsPromises.writeFile(path.join(directory, 'package.json'), PLUGIN_PACKAGE_JSON, { mode: 0o600 });
    await fsPromises.writeFile(path.join(directory, 'index.js'), PLUGIN_SOURCE, { mode: 0o600 });
    return directory;
  };

  const isExhausted = (credentialID: string, at: number) => {
    const until = exhaustedUntil.get(credentialID);
    if (until === undefined) return false;
    if (until > at) return true;
    exhaustedUntil.delete(credentialID);
    return false;
  };

  const nextCredential = (report: LimitReport, at: number) => {
    const { credentials, activeCredentialID } = report;
    const start = credentials.findIndex((credential) => credential.id === activeCredentialID);
    const order = start === -1
      ? credentials
      : [...credentials.slice(start + 1), ...credentials.slice(0, start)];
    return order.find((candidate) => !isExhausted(candidate.id, at)) ?? null;
  };

  const isModelExhausted = (sessionID: string, model: FailoverModel, at: number) => {
    const key = `${sessionID}:${model.providerID}/${model.id}`;
    const until = exhaustedModels.get(key);
    if (until === undefined) return false;
    if (until > at) return true;
    exhaustedModels.delete(key);
    return false;
  };

  const decideNow = async (report: LimitReport): Promise<LimitFailoverDecision> => {
    const at = now();
    const failure = classifyFailure(report, at);
    if (!failure) return { action: 'none' };

    forgetOldSettlements(at);
    const active = report.activeCredentialID;
    if (active) {
      const key = `${report.sessionID}:${active}`;
      const switched = switchedAt.get(active);
      if (switched !== undefined && !((settledAt.get(key) ?? -Infinity) >= switched)) {
        settledAt.set(key, at);
        return { action: 'retry' };
      }
      exhaustedUntil.set(active, failure.resetAt);
    }

    const settings = await Promise.resolve(readSettings()).catch(() => null);
    const switchProviders = Array.isArray(settings?.accountSwitchProviders) ? settings.accountSwitchProviders : [];
    if (switchProviders.includes(report.providerID)) {
      const next = nextCredential(report, at);
      if (next) {
        settledAt.set(`${report.sessionID}:${next.id}`, at);
        if (switchedAt.has(next.id)) {
          const ticket = openTicket(at, { sessionID: report.sessionID, credentialID: null, announcement: null });
          return { action: 'use-credential', credentialID: next.id, resetAt: failure.resetAt, ticket };
        }
        switchedAt.set(next.id, at);
        const ticket = openTicket(at, {
          sessionID: report.sessionID,
          credentialID: next.id,
          announcement: {
            kind: 'account',
            sessionId: report.sessionID,
            providerId: report.providerID,
            fromAccount: report.credentials.find((credential) => credential.id === active)?.label ?? null,
            toAccount: next.label,
            borrowed: false,
          },
        });
        return { action: 'use-credential', credentialID: next.id, resetAt: failure.resetAt, ticket };
      }
    }

    // The fallback chain, in order. A session on a chain model moves to the
    // next entry; a session on a model outside the chain starts at the top.
    const chain = parseModelChain(settings);
    const currentIndex = chain.findIndex((model) => model.providerID === report.providerID && model.id === report.modelID);
    const ordered = currentIndex === -1 ? chain : chain.slice(currentIndex + 1);
    const next = ordered.find((model) => !isModelExhausted(report.sessionID, model, at)) ?? null;
    if (next) {
      const episode = fallbackSince.get(report.sessionID);
      // A retry burst on the model this session just left arrives while the
      // switch for that move is already decided or done; a plain retry keeps
      // it from announcing the same move twice.
      if (
        episode
        && episode.left.providerID === report.providerID
        && episode.left.id === report.modelID
        && at - episode.at < SWITCH_GRACE_MS
      ) return { action: 'retry' };
      exhaustedModels.set(`${report.sessionID}:${report.providerID}/${report.modelID}`, failure.resetAt);
      const ticket = openTicket(at, {
        sessionID: report.sessionID,
        credentialID: null,
        announcement: {
          kind: 'model',
          sessionId: report.sessionID,
          providerId: report.providerID,
          modelId: report.modelID,
          toProviderId: next.providerID,
          toModelId: next.id,
          reason: isLimitErrorType(report.error.type) ? 'limit' : 'error',
        },
      });
      // The episode starts when the decision is made, not when the plugin
      // settles it: a lost settle report would otherwise leave the session on
      // the fallback model with nothing to return from. A decision whose
      // switch never happened is retracted by `settle` or by the next return
      // probe, whichever sees the session first.
      fallbackSince.set(report.sessionID, {
        at,
        original: episode?.original ?? { providerID: report.providerID, id: report.modelID },
        left: { providerID: report.providerID, id: report.modelID },
        ticketID: ticket,
      });
      return { action: 'switch-model', model: next, ticket };
    }
    return { action: 'none', exhausted: true };
  };

  /**
   * What the plugin should do about a new message on a session that fell back:
   * return it to the model it came from once the cooldown has passed and that
   * model may serve the session again, or keep it where it is. A session the
   * user moved to a model outside the chain ends its episode.
   */
  const decideReturnNow = async (probe: FailoverReturnProbe): Promise<LimitFailoverDecision> => {
    const at = now();
    forgetOldSettlements(at);
    const entry = fallbackSince.get(probe.sessionID);
    if (!entry) return { action: 'none' };
    // A switch decision whose outcome is still unknown may be about to move
    // the session; leave the record alone until its settle report speaks.
    if (entry.ticketID && tickets.has(entry.ticketID)) return { action: 'none' };
    const settings = await Promise.resolve(readSettings()).catch(() => null);
    const chain = parseModelChain(settings);
    const onChain = chain.some((model) => model.providerID === probe.providerID && model.id === probe.modelID);
    if (!onChain) {
      fallbackSince.delete(probe.sessionID);
      return { action: 'none' };
    }
    const { original } = entry;
    if (original.providerID === probe.providerID && original.id === probe.modelID) {
      fallbackSince.delete(probe.sessionID);
      return { action: 'none' };
    }
    if (at - entry.at < FALLBACK_RETURN_MS) return { action: 'none' };
    if (isModelExhausted(probe.sessionID, original, at)) return { action: 'none' };
    const ticket = openTicket(at, {
      sessionID: probe.sessionID,
      credentialID: null,
      announcement: {
        kind: 'model-return',
        sessionId: probe.sessionID,
        providerId: probe.providerID,
        modelId: probe.modelID,
        toProviderId: original.providerID,
        toModelId: original.id,
      },
    });
    return { action: 'switch-model', model: original, ticket };
  };

  const settle = (ticketID: string, applied: boolean, borrowed = false) => {
    const ticket = tickets.get(ticketID);
    if (!ticket) return false;
    tickets.delete(ticketID);
    ticket.release();
    if (applied) {
      const { announcement } = ticket;
      if (announcement) {
        broadcastUiEvent({
          type: 'openchamber:limit-failover',
          properties: announcement.kind === 'account' ? { ...announcement, borrowed } : announcement,
        });
      }
      if (announcement?.kind === 'model') {
        const existing = fallbackSince.get(ticket.sessionID);
        const from = { providerID: announcement.providerId, id: announcement.modelId };
        // The decision already recorded the episode; the applied report pins
        // its cooldown to the switch that actually happened, and names the
        // model the session just left for the duplicate guard. The
        // announcement's from-model stands in for the original when the
        // decision's record was already cleaned up in between.
        fallbackSince.set(ticket.sessionID, {
          at: ticket.openedAt,
          original: existing?.original ?? from,
          left: from,
        });
      } else if (announcement?.kind === 'model-return') {
        fallbackSince.delete(ticket.sessionID);
      }
    } else if (ticket.credentialID && switchedAt.get(ticket.credentialID) === ticket.openedAt) {
      switchedAt.delete(ticket.credentialID);
      settledAt.delete(`${ticket.sessionID}:${ticket.credentialID}`);
    } else if (ticket.announcement?.kind === 'model') {
      const entry = fallbackSince.get(ticket.sessionID);
      if (entry?.ticketID === ticketID) {
        // The switch never happened, so the session still stands where the
        // report found it. From the model the episode came from that ends the
        // episode; from a later chain position the episode continues there, and
        // a later decision replaces the record before its own outcome speaks.
        const from = { providerID: ticket.announcement.providerId, id: ticket.announcement.modelId };
        if (entry.original.providerID === from.providerID && entry.original.id === from.id) {
          fallbackSince.delete(ticket.sessionID);
        } else {
          fallbackSince.set(ticket.sessionID, { ...entry, at: ticket.openedAt, left: from, ticketID: undefined });
        }
      }
    }
    return true;
  };

  // One decision at a time: sessions on the same account fail together, and
  // the second report must see the switch the first one made (it then gets a
  // grace retry) instead of switching again. An account move holds the queue
  // until its settle report or the lease frees it; a model move holds only
  // account writes, so a lost settle on the chain never stalls another
  // session's report. SAFETY: every queued runner resolves to a
  // LimitFailoverDecision; the catch branch pads the chain with `undefined`
  // only so a rejected decision cannot poison the next one.
  const holdOnAccountTicket = (decision: LimitFailoverDecision) => (
    decision.action === 'use-credential' ? leases.get(decision.ticket) : undefined
  );
  const decide = (report: LimitReport) => inAccountQueue(() => decideNow(report), holdOnAccountTicket);
  const decideReturn = (probe: FailoverReturnProbe) => inAccountQueue(() => decideReturnNow(probe), holdOnAccountTicket);

  const withAccountWrite = <Result>(run: () => Promise<Result>) => inAccountQueue(async () => {
    // A model switch the plugin has not settled yet writes no account, but an
    // extension's account switch must not land inside its window either.
    await Promise.all([...leases.values()]);
    return run();
  });

  const noteAccountSwitch = (credentialID: string) => {
    const at = now();
    forgetOldSettlements(at);
    switchedAt.set(credentialID, at);
  };

  const returnSchema = z.object({
    sessionID: z.string().min(1),
    providerID: z.string().min(1),
    modelID: z.string().min(1),
  });

  const registerRoutes = (app: Application, express: Pick<ExpressFactory, 'json'>) => {
    app.post(ROUTE, express.json({ limit: '256kb' }), async (req, res) => {
      if (!authorizeRequest(req)) return res.status(401).json({ error: 'Unauthorized' });
      const report = reportSchema.safeParse(req.body);
      if (!report.success) return res.status(400).json({ error: 'Invalid limit report' });
      const decision = await decide(report.data);
      if (res.destroyed) {
        if ('ticket' in decision) settle(decision.ticket, false);
        return;
      }
      return res.json(decision);
    });
    app.post(`${ROUTE}/return`, express.json({ limit: '16kb' }), async (req, res) => {
      if (!authorizeRequest(req)) return res.status(401).json({ error: 'Unauthorized' });
      const probe = returnSchema.safeParse(req.body);
      if (!probe.success) return res.status(400).json({ error: 'Invalid return probe' });
      const decision = await decideReturn(probe.data);
      if (res.destroyed) {
        if ('ticket' in decision) settle(decision.ticket, false);
        return;
      }
      return res.json(decision);
    });
    app.post(`${ROUTE}/settle`, express.json({ limit: '16kb' }), (req, res) => {
      if (!authorizeRequest(req)) return res.status(401).json({ error: 'Unauthorized' });
      const outcome = settleSchema.safeParse(req.body);
      if (!outcome.success) return res.status(400).json({ error: 'Invalid outcome' });
      return res.json({ settled: settle(outcome.data.ticket, outcome.data.applied, outcome.data.borrowed) });
    });
  };

  return { pluginDirectory, materializePlugin, decide, decideReturn, settle, withAccountWrite, noteAccountSwitch, registerRoutes };
};
