import { z } from 'zod';

export const limitFailoverSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('account'),
    sessionId: z.string().min(1),
    providerId: z.string().min(1),
    fromAccount: z.string().nullable(),
    toAccount: z.string().min(1),
    borrowed: z.boolean().default(false),
  }),
  z.object({
    kind: z.literal('model'),
    sessionId: z.string().min(1),
    providerId: z.string().min(1),
    modelId: z.string().min(1),
    toProviderId: z.string().min(1),
    toModelId: z.string().min(1),
    reason: z.enum(['limit', 'error']).optional().catch(undefined),
  }),
  z.object({
    kind: z.literal('model-return'),
    sessionId: z.string().min(1),
    providerId: z.string().min(1),
    modelId: z.string().min(1),
    toProviderId: z.string().min(1),
    toModelId: z.string().min(1),
  }),
]);

export type LimitFailoverNotice = z.infer<typeof limitFailoverSchema>;

export type LimitFailoverEvent = { type: 'limit-failover'; failover: LimitFailoverNotice };
