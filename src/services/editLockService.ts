import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { supabase } from '../lib/supabase';

export type LockEntityType = 'menu_item' | 'sop_version';

export interface EditLockState {
  /** True once this session holds the lock and editing may proceed. */
  acquired: boolean;
  /** Who currently holds the lock, if not this session. */
  lockedByName: string | null;
  /** Still attempting to acquire (or waiting on the initial check). */
  checking: boolean;
  /**
   * Explicitly release the lock now, awaited. Call this from a deliberate
   * "leave the editor" action (e.g. the back button) before navigating —
   * the automatic blur-triggered release below is fire-and-forget and can
   * lose the race against the navigation tearing the screen down before
   * the request lands, leaving the lock to expire via the 60s staleness
   * window instead of releasing immediately.
   */
  release: () => Promise<void>;
}

const HEARTBEAT_MS = 20_000;

/**
 * Presence-based edit lock (migration 027). Acquires on focus, sends a
 * heartbeat every 20s to keep the lock alive, and releases on blur. If
 * another session holds a live lock, `acquired` stays false and
 * `lockedByName` names who — callers should render read-only / disable
 * saving in that case. A crashed/closed session's lock goes stale after 60s
 * server-side, so the next admin can take over without manual intervention.
 *
 * Uses useFocusEffect rather than a plain useEffect: expo-router freezes
 * (rather than unmounts) a screen when you navigate back from it, so a
 * regular unmount-cleanup never fires. useFocusEffect's cleanup runs on
 * blur instead, which fires correctly even for a frozen screen — but it's
 * still a fire-and-forget call issued right as navigation starts, so it can
 * lose the race against the navigation completing. Callers that trigger
 * navigation themselves (e.g. a back button) should call the returned
 * `release()` and await it before navigating, for an immediate release
 * instead of waiting on this best-effort blur handler or the 60s fallback.
 */
export function useEditLock(
  entityType: LockEntityType,
  entityId: string | null,
  enabled: boolean,
): EditLockState {
  const [state, setState] = useState<Omit<EditLockState, 'release'>>({
    acquired: false,
    lockedByName: null,
    checking: true,
  });

  // Mirrors the latest entityType/entityId so `release` (a stable callback)
  // always targets the currently-locked entity without needing to be
  // recreated on every render.
  const targetRef = useRef<{ entityType: LockEntityType; entityId: string | null }>({
    entityType,
    entityId,
  });
  targetRef.current = { entityType, entityId };

  const release = useCallback(async () => {
    const { entityType: t, entityId: id } = targetRef.current;
    if (!id) return;
    await supabase.rpc('release_edit_lock', { p_entity_type: t, p_entity_id: id });
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (!enabled || !entityId) {
        setState({ acquired: false, lockedByName: null, checking: false });
        return;
      }

      let cancelled = false;
      let heartbeat: ReturnType<typeof setInterval> | null = null;

      async function acquire() {
        setState((s) => ({ ...s, checking: true }));
        const { data, error } = await supabase.rpc('acquire_edit_lock', {
          p_entity_type: entityType,
          p_entity_id: entityId,
        });
        if (cancelled) return;
        if (error) {
          // Fail open to read-only rather than blocking the screen entirely —
          // a lock-service hiccup shouldn't make the content inaccessible.
          setState({ acquired: false, lockedByName: null, checking: false });
          return;
        }
        const row = (data as { acquired: boolean; locked_by_name: string | null }[] | null)?.[0];
        if (row?.acquired) {
          setState({ acquired: true, lockedByName: null, checking: false });
          heartbeat = setInterval(() => {
            void supabase.rpc('heartbeat_edit_lock', {
              p_entity_type: entityType,
              p_entity_id: entityId,
            });
          }, HEARTBEAT_MS);
        } else {
          setState({
            acquired: false,
            lockedByName: row?.locked_by_name ?? 'someone else',
            checking: false,
          });
        }
      }
      void acquire();

      return () => {
        cancelled = true;
        if (heartbeat) clearInterval(heartbeat);
        void supabase.rpc('release_edit_lock', {
          p_entity_type: entityType,
          p_entity_id: entityId,
        });
      };
    }, [entityType, entityId, enabled]),
  );

  return { ...state, release };
}
