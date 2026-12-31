import { useEffect, useRef } from 'react';
import type React from 'react';

const OVERLAY_STATE_KEY = 'stokcekOverlayId';

interface OverlayEntry {
  id: string;
  onClose: () => void;
  isDisabled: () => boolean;
  poppedByHistory: boolean;
}

let seq = 0;
const overlayStack: OverlayEntry[] = [];
/** Mirrors overlay IDs pushed onto window.history from oldest to newest. */
let pushedHistoryIds: string[] = [];
/** Overlays closed via UI (X/backdrop/Escape/Save) awaiting a batched history.go(-n). */
const closedAwaitingBack = new Set<string>();
let flushTimer: number | null = null;
/** Counts in-flight programmatic history.go(-n) calls so popstate ignores them. */
let pendingSyntheticBacks = 0;
/** Latest same-path URL written via replaceState while an overlay was open/closing. */
let pendingRestoreUrl: string | null = null;

function readHistoryOverlayId(): string | null {
  if (typeof window === 'undefined') return null;
  const raw = window.history.state;
  if (raw && typeof raw === 'object' && typeof (raw as Record<string, unknown>)[OVERLAY_STATE_KEY] === 'string') {
    return (raw as Record<string, unknown>)[OVERLAY_STATE_KEY] as string;
  }
  return null;
}

function writeHistoryOverlay(mode: 'push' | 'replace', id: string) {
  if (typeof window === 'undefined') return;
  const raw = window.history.state;
  const base = raw && typeof raw === 'object' ? { ...(raw as Record<string, unknown>) } : {};
  base[OVERLAY_STATE_KEY] = id;
  if (mode === 'push') {
    window.history.pushState(base, '', window.location.href);
  } else {
    window.history.replaceState(base, '', window.location.href);
  }
}

function cancelFlush() {
  if (flushTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(flushTimer);
    flushTimer = null;
  }
}

function flushClosedOverlays() {
  flushTimer = null;
  if (typeof window === 'undefined' || closedAwaitingBack.size === 0) return;

  const currentId = readHistoryOverlayId();
  if (!currentId || !closedAwaitingBack.has(currentId)) {
    // Route change, logout, or another overlay replaced the top history entry.
    closedAwaitingBack.clear();
    pendingRestoreUrl = null;
    return;
  }

  // Count how many contiguous entries from the top of pushedHistoryIds can be popped.
  let popCount = 0;
  while (pushedHistoryIds.length > 0) {
    const topId = pushedHistoryIds[pushedHistoryIds.length - 1];
    if (!closedAwaitingBack.has(topId)) break;
    pushedHistoryIds.pop();
    closedAwaitingBack.delete(topId);
    popCount++;
  }
  closedAwaitingBack.clear();

  if (popCount > 0) {
    pendingSyntheticBacks++;
    window.history.go(-popCount);
  } else {
    pendingRestoreUrl = null;
  }
}

function scheduleFlush() {
  if (typeof window === 'undefined' || flushTimer !== null) return;
  // Defer past the current React commit so route pushState or replacement overlays
  // run first and prevent popping a newly navigated page.
  flushTimer = window.setTimeout(flushClosedOverlays, 0);
}

/**
 * Call whenever the app pushes a new route URL into browser history
 * so pending overlay cleanups never pop the newly pushed route.
 */
export function notifyRoutePushed() {
  cancelFlush();
  closedAwaitingBack.clear();
  pushedHistoryIds = [];
  pendingRestoreUrl = null;
}

/**
 * Call after a same-path `history.replaceState` URL update (e.g. `?loc=` from a
 * scan that also closes the scanner modal) so popping the closing overlay entry
 * does not revert the address bar to the pre-scan query string.
 */
export function notifyRouteQueryUpdated(nextUrl: string) {
  if (
    closedAwaitingBack.size > 0 ||
    pendingSyntheticBacks > 0 ||
    pushedHistoryIds.length > 0
  ) {
    pendingRestoreUrl = nextUrl;
  }
}

/**
 * Call on logout or full navigation reset.
 */
export function resetOverlayHistory() {
  cancelFlush();
  closedAwaitingBack.clear();
  pushedHistoryIds = [];
  overlayStack.length = 0;
  pendingSyntheticBacks = 0;
  pendingRestoreUrl = null;
}

/**
 * Handles browser/hardware Back for the topmost open overlay.
 * Returns `true` if the popstate event was consumed and the app router should ignore it.
 */
export function handleOverlayPopState(): boolean {
  if (pendingSyntheticBacks > 0) {
    pendingSyntheticBacks--;
    if (pendingRestoreUrl) {
      const restoreUrl = pendingRestoreUrl;
      pendingRestoreUrl = null;
      if (
        typeof window !== 'undefined' &&
        restoreUrl.split('?')[0] === window.location.pathname
      ) {
        window.history.replaceState(window.history.state ?? null, '', restoreUrl);
      }
    }
    return true;
  }

  if (overlayStack.length === 0) {
    return false;
  }

  const top = overlayStack[overlayStack.length - 1];
  const currentId = readHistoryOverlayId();

  // Only consume if the browser actually stepped away from the top overlay entry.
  if (currentId === top.id) {
    return false;
  }

  if (top.isDisabled()) {
    // Keep busy/saving modal open by restoring its history entry.
    writeHistoryOverlay('push', top.id);
    return true;
  }

  overlayStack.pop();
  top.poppedByHistory = true;
  if (pushedHistoryIds[pushedHistoryIds.length - 1] === top.id) {
    pushedHistoryIds.pop();
  } else {
    pushedHistoryIds = pushedHistoryIds.filter((pid) => pid !== top.id);
  }
  closedAwaitingBack.delete(top.id);
  pendingRestoreUrl = null;
  top.onClose();
  return true;
}

function registerOverlay(onClose: () => void, isDisabled: () => boolean): OverlayEntry {
  const id = `ov-${++seq}`;
  const entry: OverlayEntry = {
    id,
    onClose,
    isDisabled,
    poppedByHistory: false,
  };
  overlayStack.push(entry);

  const currentId = readHistoryOverlayId();
  if (currentId && closedAwaitingBack.has(currentId)) {
    // Another overlay closed in the same commit (e.g. Detail -> Scrap modal):
    // reuse its history entry instead of stacking an extra Back step.
    cancelFlush();
    const replaceIdx = pushedHistoryIds.lastIndexOf(currentId);
    if (replaceIdx >= 0) {
      pushedHistoryIds[replaceIdx] = id;
    } else {
      pushedHistoryIds.push(id);
    }
    closedAwaitingBack.delete(currentId);
    pendingRestoreUrl = null;
    writeHistoryOverlay('replace', id);
  } else {
    pushedHistoryIds.push(id);
    writeHistoryOverlay('push', id);
  }

  return entry;
}

function unregisterOverlay(entry: OverlayEntry) {
  if (entry.poppedByHistory) return;
  const idx = overlayStack.lastIndexOf(entry);
  if (idx >= 0) {
    overlayStack.splice(idx, 1);
  }
  closedAwaitingBack.add(entry.id);
  scheduleFlush();
}

/**
 * Registers an open modal/drawer/sheet/lightbox with the browser history stack
 * so pressing the phone/browser Back button closes the topmost overlay first.
 */
export function useBackClose(
  active: boolean,
  onClose: () => void,
  disabledRef?: React.RefObject<boolean>
) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!active || typeof window === 'undefined') return;
    const entry = registerOverlay(
      () => onCloseRef.current(),
      () => Boolean(disabledRef?.current)
    );
    return () => {
      unregisterOverlay(entry);
    };
  }, [active, disabledRef]);
}
