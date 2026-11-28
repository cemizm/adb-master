import { create } from 'zustand';
import { Device } from '../types';

interface AppInstallerStore {
  targets: Device[];
  revision: number;
  open: (devices: Device[]) => void;
  close: () => void;
  installed: () => void;
}

export const useAppInstallerStore = create<AppInstallerStore>((set) => ({
  targets: [],
  revision: 0,
  open: (devices) => set({ targets: devices.filter((device) => device.state === 'device').map((device) => ({ ...device })) }),
  close: () => set({ targets: [] }),
  installed: () => set((state) => ({ revision: state.revision + 1 })),
}));
