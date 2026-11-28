import { matchPath } from 'react-router-dom';

const deviceRoutes = [
  '/apps/:serial', '/files/:serial', '/network/:serial', '/logcat/:serial',
  '/screen/:serial', '/terminal/:serial', '/devices/:serial/info',
  '/devices/:serial/input', '/devices/:serial/settings',
];

export function getDeviceRoute(pathname: string) {
  for (const pattern of deviceRoutes) {
    const match = matchPath(pattern, pathname);
    if (match?.params.serial) return { pattern, serial: decodeURIComponent(match.params.serial) };
  }
  return undefined;
}
