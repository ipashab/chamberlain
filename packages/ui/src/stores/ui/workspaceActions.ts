import { shownMobileWorkspaceTabs, storedMobileWorkspaceTabOrder } from '@/lib/mobileWorkspaceTabs';
import { carrySurfaceToZone, getZoneView, railDockOf, withRailDock, withZoneView, zoneOfMode, CONTEXT_ZONES } from '@/lib/workspace/zones';
import {
  balanceSplitAt,
  CHAT_NODE,
  closeLeaf,
  moveTabToLeaf,
  splitChat,
  splitLeaf,
} from '@/lib/workspace/layoutTree';
import type { ContextZonePlacement } from '@/lib/workspace/zones';
import { sanitizeWorkStatusSectionOrder } from '@/components/chat/work-status/sections';
import { clampContextEditorTreeWidth, clampGitSidebarWidth, clampWorkflowsSidebarWidth } from './preferences';
import type { ContextPanelDirectoryState, UIStoreSlice } from './types';
import { normalizeDirectoryPath, clampContextZoneSize } from './contextTabs';
import {
  touchContextPanelState,
  clampContextPanelRoots,
} from './contextPanelState';

export const createWorkspaceActions: UIStoreSlice<
  | 'toggleSidebar'
  | 'setSidebarOpen'
  | 'setSidebarFoldedForExpandedZone'
  | 'setSidebarWidth'
  | 'setContextRailOrder'
  | 'toggleContextEditorTree'
  | 'toggleContextEditor'
  | 'setContextEditorTreeWidth'
  | 'setGitSidebarWidth'
  | 'setWorkflowsSidebarWidth'
  | 'closeContextPanel'
  | 'closeContextZone'
  | 'toggleContextPanelExpanded'
  | 'setContextZoneSize'
  | 'setContextZoneExpandedChatSize'
  | 'moveContextSurfaceToZone'
  | 'splitLayoutRegion'
  | 'closeLayoutRegion'
  | 'balanceLayoutSplit'
  | 'moveContextPanelTabToLeaf'
  | 'setContextRailDock'
  | 'setWorkStatusSectionExpanded'
  | 'setMessageQueueExpanded'
  | 'setWorkStatusScrollTop'
  | 'setWorkStatusPanelEnabled'
  | 'setWorkStatusPanelVisible'
  | 'setWorkStatusPanelFits'
  | 'setWorkStatusOverlayOpen'
  | 'setWorkStatusSectionVisible'
  | 'setWorkStatusHiddenSections'
  | 'setMobileWorkStatusSectionVisible'
  | 'setMobileWorkStatusHiddenSections'
  | 'setWorkStatusSectionOrder'
  | 'setContextRailSurfaceVisible'
  | 'setContextRailHiddenSurfaces'
  | 'setMobileWorkspaceTabOrder'
  | 'setMobileWorkspaceTabVisible'
> = (set, get) => ({
  toggleSidebar: () => {
    set((state) => ({ isSidebarOpen: !state.isSidebarOpen }));
  },

  setSidebarOpen: (open) => {
    set((state) => state.isSidebarOpen === open ? state : { isSidebarOpen: open });
  },

  setSidebarFoldedForExpandedZone: (folded) => {
    set((state) => state.sidebarFoldedForExpandedZone === folded ? state : { sidebarFoldedForExpandedZone: folded });
  },

  setSidebarWidth: (width) => {
    set({ sidebarWidth: width });
  },

  setContextRailOrder: (order) => {
    const sanitized = Array.isArray(order)
      ? order.filter((id, index) => typeof id === 'string' && id.trim() !== '' && order.indexOf(id) === index)
      : [];
    set({ contextRailOrder: sanitized });
  },

  toggleContextEditorTree: () => {
    set((state) => (state.contextEditorTreeVisible && !state.contextEditorVisible
      ? { contextEditorTreeVisible: false, contextEditorVisible: true }
      : { contextEditorTreeVisible: !state.contextEditorTreeVisible }));
  },

  toggleContextEditor: () => {
    set((state) => (state.contextEditorVisible && !state.contextEditorTreeVisible
      ? { contextEditorVisible: false, contextEditorTreeVisible: true }
      : { contextEditorVisible: !state.contextEditorVisible }));
  },

  setContextEditorTreeWidth: (width) => {
    if (!Number.isFinite(width)) {
      return;
    }
    set({ contextEditorTreeWidth: clampContextEditorTreeWidth(width) });
  },

  setGitSidebarWidth: (width) => {
    if (!Number.isFinite(width)) {
      return;
    }
    set({ gitSidebarWidth: clampGitSidebarWidth(width) });
  },

  setWorkflowsSidebarWidth: (width) => {
    if (!Number.isFinite(width)) {
      return;
    }
    set({ workflowsSidebarWidth: clampWorkflowsSidebarWidth(width) });
  },

  closeContextPanel: (directory) => {
    // Вся раскладка сворачивается обратно к чату; вкладки остаются в ленте
    // и входят в область при следующем открытии.
    const normalizedDirectory = normalizeDirectoryPath((directory || '').trim());
    if (!normalizedDirectory) {
      return;
    }
    set((state) => {
      const prev = state.contextPanelByDirectory[normalizedDirectory];
      if (!prev || prev.layout.kind === 'chat') {
        return state;
      }
      const byDirectory = {
        ...state.contextPanelByDirectory,
        [normalizedDirectory]: { ...prev, layout: CHAT_NODE },
      };
      return { contextPanelByDirectory: clampContextPanelRoots(byDirectory, 20) };
    });
  },

  closeContextZone: (directory, zone) => {
    const normalizedDirectory = normalizeDirectoryPath((directory || '').trim());
    if (!normalizedDirectory) {
      return;
    }

    set((state) => {
      const prev = state.contextPanelByDirectory[normalizedDirectory];
      if (!prev || !getZoneView(prev, zone).isOpen) {
        return state;
      }

      const byDirectory = {
        ...state.contextPanelByDirectory,
        [normalizedDirectory]: withZoneView(touchContextPanelState(prev, state.contextSurfaceZones), zone, { isOpen: false }),
      };

      return { contextPanelByDirectory: clampContextPanelRoots(byDirectory, 20) };
    });
  },

  toggleContextPanelExpanded: (directory, zone = 'right') => {
    const normalizedDirectory = normalizeDirectoryPath((directory || '').trim());
    if (!normalizedDirectory) {
      return;
    }

    set((state) => {
      const prev = state.contextPanelByDirectory[normalizedDirectory];
      const current = touchContextPanelState(prev, state.contextSurfaceZones);
      const expanded = !getZoneView(current, zone).expanded;
      let next = current;
      for (const other of CONTEXT_ZONES) {
        next = withZoneView(next, other, { expanded: other === zone ? expanded : false });
      }
      const byDirectory = {
        ...state.contextPanelByDirectory,
        [normalizedDirectory]: next,
      };

      return { contextPanelByDirectory: clampContextPanelRoots(byDirectory, 20) };
    });
  },

  setContextZoneSize: (zone, size) => {
    set((state) => ({ contextZoneSizes: { ...state.contextZoneSizes, [zone]: clampContextZoneSize(zone, size) } }));
  },

  setContextZoneExpandedChatSize: (zone, size) => {
    if (!Number.isFinite(size)) return;
    set((state) => ({ contextZoneExpandedChatSizes: { ...state.contextZoneExpandedChatSizes, [zone]: Math.max(0, Math.round(size)) } }));
  },

  moveContextSurfaceToZone: (mode, zone) => {
    if (zoneOfMode(get().contextSurfaceZones, mode) === zone) {
      return;
    }
    set((state) => {
      const from = zoneOfMode(state.contextSurfaceZones, mode);
      if (from === zone) {
        return state;
      }

      const placement: ContextZonePlacement = { ...state.contextSurfaceZones };
      if (zone === railDockOf(placement)) {
        delete placement[mode];
      } else {
        placement[mode] = zone;
      }

      const byDirectory: Record<string, ContextPanelDirectoryState> = {};
      for (const [directory, panel] of Object.entries(state.contextPanelByDirectory)) {
        byDirectory[directory] = carrySurfaceToZone(panel, mode, from, zone, placement);
      }

      return { contextSurfaceZones: placement, contextPanelByDirectory: byDirectory };
    });
  },

  splitLayoutRegion: (directory, target, axis, fraction, placement = 'end') => {
    const normalizedDirectory = normalizeDirectoryPath((directory || '').trim());
    if (!normalizedDirectory) {
      return null;
    }
    let newLeafId: string | null = null;
    set((state) => {
      const prev = state.contextPanelByDirectory[normalizedDirectory];
      const current = touchContextPanelState(prev, state.contextSurfaceZones);
      // Размещение «в начало» ставит свежую область первой: новый лист со
      // стороны инлайн-начала (ось row) или сверху (ось column) относительно
      // соседа — туда, куда говорит сброс на этом крае.
      const split = target === 'chat'
        ? splitChat(current.layout, axis, { fraction, chatLast: placement === 'start' })
        : splitLeaf(current.layout, target.leafId, axis, { fraction, newLeafFirst: placement === 'start' });
      if (split === null) {
        return state;
      }
      newLeafId = split.newLeaf.id;
      const byDirectory = {
        ...state.contextPanelByDirectory,
        [normalizedDirectory]: { ...current, layout: split.tree },
      };
      return { contextPanelByDirectory: clampContextPanelRoots(byDirectory, 20) };
    });
    return newLeafId;
  },

  closeLayoutRegion: (directory, leafId) => {
    const normalizedDirectory = normalizeDirectoryPath((directory || '').trim());
    if (!normalizedDirectory) {
      return;
    }
    set((state) => {
      const prev = state.contextPanelByDirectory[normalizedDirectory];
      const current = touchContextPanelState(prev, state.contextSurfaceZones);
      const next = closeLeaf(current.layout, leafId);
      if (next === current.layout) {
        return state;
      }
      const byDirectory = {
        ...state.contextPanelByDirectory,
        [normalizedDirectory]: { ...current, layout: next },
      };
      return { contextPanelByDirectory: clampContextPanelRoots(byDirectory, 20) };
    });
  },

  balanceLayoutSplit: (directory, splitId, leadingIndex, trailingIndex, trailingShare) => {
    const normalizedDirectory = normalizeDirectoryPath((directory || '').trim());
    if (!normalizedDirectory) {
      return;
    }
    set((state) => {
      const prev = state.contextPanelByDirectory[normalizedDirectory];
      const current = touchContextPanelState(prev, state.contextSurfaceZones);
      const next = balanceSplitAt(current.layout, splitId, leadingIndex, trailingIndex, trailingShare);
      if (next === current.layout) {
        return state;
      }
      const byDirectory = {
        ...state.contextPanelByDirectory,
        [normalizedDirectory]: { ...current, layout: next },
      };
      return { contextPanelByDirectory: clampContextPanelRoots(byDirectory, 20) };
    });
  },

  moveContextPanelTabToLeaf: (directory, tabId, leafId, index) => {
    const normalizedDirectory = normalizeDirectoryPath((directory || '').trim());
    if (!normalizedDirectory) {
      return;
    }
    set((state) => {
      const prev = state.contextPanelByDirectory[normalizedDirectory];
      const current = touchContextPanelState(prev, state.contextSurfaceZones);
      const layout = moveTabToLeaf(current.layout, tabId, leafId, index === undefined ? undefined : { index });
      if (layout === current.layout) {
        return state;
      }
      const byDirectory = {
        ...state.contextPanelByDirectory,
        [normalizedDirectory]: { ...current, layout },
      };
      return { contextPanelByDirectory: clampContextPanelRoots(byDirectory, 20) };
    });
  },

  setContextRailDock: (dock) => {
    if (railDockOf(get().contextSurfaceZones) === dock) {
      return;
    }
    set((state) => {
      if (railDockOf(state.contextSurfaceZones) === dock) {
        return state;
      }
      // Форк: на экране — дерево раскладки, док его не трогает; смену дока
      // отслеживает лишь рельса, открытые области остаются на своих местах.
      return { contextSurfaceZones: withRailDock(state.contextSurfaceZones, dock) };
    });
  },

  setWorkStatusSectionExpanded: (sectionId, expanded) => {
    set((state) => (
      state.workStatusExpandedSections[sectionId] === expanded
        ? state
        : {
          workStatusExpandedSections: {
            ...state.workStatusExpandedSections,
            [sectionId]: expanded,
          },
        }
    ));
  },

  setMessageQueueExpanded: (expanded) => {
    set((state) => (state.messageQueueExpanded === expanded ? state : { messageQueueExpanded: expanded }));
  },

  setWorkStatusScrollTop: (scrollTop) => {
    set({ workStatusScrollTop: Math.max(0, scrollTop) });
  },

  setWorkStatusPanelEnabled: (enabled) => {
    set({ workStatusPanelEnabled: enabled });
  },

  setWorkStatusPanelVisible: (visible) => {
    set((state) => (state.workStatusPanelVisible === visible ? state : { workStatusPanelVisible: visible }));
  },

  setWorkStatusPanelFits: (fits) => {
    set((state) => {
      if (state.workStatusPanelFits === fits) return state;
      return fits
        ? { workStatusPanelFits: true, workStatusOverlayOpen: false }
        : { workStatusPanelFits: false };
    });
  },

  setWorkStatusOverlayOpen: (open) => {
    set((state) => (state.workStatusOverlayOpen === open ? state : { workStatusOverlayOpen: open }));
  },

  setWorkStatusSectionVisible: (sectionId, visible) => {
    set((state) => {
      const hidden = state.workStatusHiddenSections;
      const isHidden = hidden.includes(sectionId);
      if (visible === !isHidden) return state;
      return {
        workStatusHiddenSectionsExplicit: true,
        workStatusHiddenSections: visible
          ? hidden.filter((entry) => entry !== sectionId)
          : [...hidden, sectionId],
      };
    });
  },

  setWorkStatusHiddenSections: (sectionIds) => {
    set({ workStatusHiddenSections: [...new Set(sectionIds)], workStatusHiddenSectionsExplicit: true });
  },

  setMobileWorkStatusSectionVisible: (sectionId, visible) => {
    set((state) => {
      const hidden = state.mobileWorkStatusHiddenSections;
      if (visible === !hidden.includes(sectionId)) return state;
      return {
        mobileWorkStatusHiddenSections: visible
          ? hidden.filter((entry) => entry !== sectionId)
          : [...hidden, sectionId],
      };
    });
  },

  setMobileWorkStatusHiddenSections: (sectionIds) => {
    set({ mobileWorkStatusHiddenSections: [...new Set(sectionIds)] });
  },

  setWorkStatusSectionOrder: (sectionIds) => {
    set({ workStatusSectionOrder: sanitizeWorkStatusSectionOrder(sectionIds), workStatusSectionOrderExplicit: true });
  },

  setContextRailSurfaceVisible: (surfaceId, visible) => {
    set((state) => {
      const hidden = state.contextRailHiddenSurfaces;
      const isHidden = hidden.includes(surfaceId);
      if (visible === !isHidden) return state;
      return {
        contextRailHiddenSurfaces: visible
          ? hidden.filter((entry) => entry !== surfaceId)
          : [...hidden, surfaceId],
      };
    });
  },

  setContextRailHiddenSurfaces: (surfaceIds) => {
    set({ contextRailHiddenSurfaces: [...new Set(surfaceIds)] });
  },

  setMobileWorkspaceTabOrder: (order) => {
    set((state) => ({ mobileWorkspaceTabOrder: storedMobileWorkspaceTabOrder(order, state.mobileWorkspaceTabOrder) }));
  },

  setMobileWorkspaceTabVisible: (tab, visible, extensions) => {
    set((state) => {
      const hidden = state.mobileWorkspaceHiddenTabs;
      if (visible) {
        return hidden.includes(tab) ? { mobileWorkspaceHiddenTabs: hidden.filter((entry) => entry !== tab) } : state;
      }
      if (hidden.includes(tab)) return state;
      const shown = shownMobileWorkspaceTabs(state.mobileWorkspaceTabOrder, hidden, extensions);
      if (shown.length <= 1) return state;
      return { mobileWorkspaceHiddenTabs: [...hidden, tab] };
    });
  },
});
