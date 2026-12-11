'use client';
/** Live simulation overlay state, kept separate from the editor store so 5 Hz frames don't re-render panels. */
import type { SimFrameDTO } from '@dt/shared';
import { create } from 'zustand';

export interface SimViewState {
  runId: string | null;
  status: string | null;
  frame: SimFrameDTO | null;
  overlays: { vehicles: boolean; pedestrians: boolean; density: boolean; pollution: boolean };
  setRun(runId: string | null, status?: string | null): void;
  setStatus(status: string): void;
  setFrame(frame: SimFrameDTO): void;
  toggle(k: keyof SimViewState['overlays']): void;
}

export const useSimView = create<SimViewState>((set, get) => ({
  runId: null,
  status: null,
  frame: null,
  overlays: { vehicles: true, pedestrians: true, density: false, pollution: false },
  setRun(runId, status = null) {
    set({ runId, status, frame: null });
  },
  setStatus(status) {
    set({ status });
  },
  setFrame(frame) {
    if (frame.runId !== get().runId) return;
    // grids are only sent once per second; keep the last ones between frames
    const prev = get().frame;
    set({ frame: { ...frame, density: frame.density ?? prev?.density, pollution: frame.pollution ?? prev?.pollution } });
  },
  toggle(k) {
    set({ overlays: { ...get().overlays, [k]: !get().overlays[k] } });
  },
}));
