import React, { useEffect, useRef } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { getDeviceRoute } from '../../device-route';
import { Sidebar } from './Sidebar';
import { Header } from './Header';
import { AppInstaller } from '../apps/AppInstaller';
import { useAppInstallerStore } from '../../store/app-installer.store';
import { useDeviceStore } from '../../store/device.store';
import { useConnectionStore } from '../../store/connection.store';
import { devicesSocket } from '../../socket/socket-client';
import { Device } from '../../types';
import './AppShell.css';

export const AppShell: React.FC = () => {
  const setDevices = useDeviceStore((s) => s.setDevices);
  const selectDevice = useDeviceStore((s) => s.selectDevice);
  const location = useLocation();
  const deviceRoute = getDeviceRoute(location.pathname);
  const routeSerial = deviceRoute?.serial;
  const routeSerialRef = useRef(routeSerial);
  const installerOpen = useAppInstallerStore((state) => state.targets.length > 0);
  routeSerialRef.current = routeSerial;

  useEffect(() => {
    if (routeSerial) selectDevice(routeSerial);
  }, [routeSerial, selectDevice]);
  const connectionMode = useConnectionStore((s) => s.mode);
  const connected = useConnectionStore((s) => s.connected);

  useEffect(() => {
    devicesSocket.connect();

    devicesSocket.on('devices:changed', (devices: Device[]) => {
      setDevices(devices);
      const serial = routeSerialRef.current;
      if (serial && devices.some((device) => device.serial === serial) && useDeviceStore.getState().selectedSerial !== serial) {
        selectDevice(serial);
      }
    });

    return () => {
      devicesSocket.off('devices:changed');
      devicesSocket.disconnect();
    };
  }, [setDevices, selectDevice, connectionMode, connected]);

  return (
    <div className="app-shell">
      <Sidebar />
      <div className="app-main">
        <Header />
        <div className="app-content">
          {/* Reset device-specific forms; Screen keeps an active stream across a switch. */}
          <Outlet key={deviceRoute?.pattern === '/screen/:serial' ? 'screen' : routeSerial} />
        </div>
      </div>
      {installerOpen && <AppInstaller />}
    </div>
  );
};
