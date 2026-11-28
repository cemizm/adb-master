import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { pairWireless } from '../../api/devices.api';
import { Modal } from './Modal';

interface PairDeviceModalProps {
  onClose: () => void;
  onPaired: (host: string) => void;
}

export const PairDeviceModal: React.FC<PairDeviceModalProps> = ({ onClose, onPaired }) => {
  const { t } = useTranslation();
  const [host, setHost] = useState('');
  const [port, setPort] = useState('');
  const [code, setCode] = useState('');
  const [pairing, setPairing] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(0);
  useEffect(() => () => { request.current++; }, []);
  const close = () => { request.current++; onClose(); };

  const pair = async () => {
    if (pairing) return;
    if (!host.trim() || !Number.isInteger(Number(port)) || Number(port) < 1 || Number(port) > 65535 || !/^\d{6}$/.test(code)) {
      setError(t('devices.pairInvalid'));
      return;
    }
    const id = ++request.current;
    setPairing(true);
    setError('');
    try {
      await pairWireless(host.trim(), Number(port), code);
      if (id === request.current) {
        setCode('');
        onPaired(host.trim());
      }
    } catch (error) {
      if (id === request.current) setError((error as Error).message);
    } finally {
      if (id === request.current) setPairing(false);
    }
  };

  return (
    <Modal open title={t('devices.pairWireless')} onCancel={close} onConfirm={pair}
      confirmLabel={pairing ? t('devices.pairing') : t('devices.pairDevice')}>
      <form className="wireless-form" onSubmit={(event) => { event.preventDefault(); void pair(); }}>
        <p className="pair-instructions">{t('devices.pairHint')}</p>
        <label className="wireless-field">
          <span>{t('devices.host')}</span>
          <input autoFocus value={host} onChange={(event) => setHost(event.target.value)}
            placeholder="192.168.1.100" disabled={pairing} />
        </label>
        <label className="wireless-field">
          <span>{t('devices.pairingPort')}</span>
          <input type="number" min={1} max={65535} value={port}
            onChange={(event) => setPort(event.target.value)} disabled={pairing} />
        </label>
        <label className="wireless-field">
          <span>{t('devices.pairingCode')}</span>
          <input type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6}
            value={code} onChange={(event) => setCode(event.target.value)} disabled={pairing} />
        </label>
        {error && <div className="wireless-error" role="alert">{error}</div>}
      </form>
    </Modal>
  );
};
