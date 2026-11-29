import React, { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { shellSocket } from '../socket/socket-client';
import { uploadScript } from '../api/shell.api';
import { Button } from '../components/common/Button';
import { showToast } from '../components/common/Toast';
import '@xterm/xterm/css/xterm.css';
import './TerminalPage.css';

export const TerminalPage: React.FC = () => {
  const { t } = useTranslation();
  const { serial } = useParams<{ serial: string }>();
  const termRef = useRef<HTMLDivElement>(null);
  const reconnectRef = useRef<(() => void) | null>(null);
  const [status, setStatus] = useState<'connecting' | 'connected' | 'disconnected'>('connecting');
  const connected = status === 'connected';
  const [scriptResults, setScriptResults] = useState<string[] | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!termRef.current) return;

    const theme = getComputedStyle(document.documentElement);
    const term = new Terminal({
      theme: {
        background: theme.getPropertyValue('--color-code-bg').trim() || '#1e2130',
        foreground: theme.getPropertyValue('--color-text-primary').trim() || '#e4e7ec',
        cursor: theme.getPropertyValue('--color-accent').trim() || '#3b82f6',
      },
      fontFamily: '"JetBrains Mono", "Fira Code", monospace',
      fontSize: 13,
      cursorBlink: true,
    });

    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(termRef.current);
    fit.fit();

    term.writeln('ADB Master Terminal');
    term.writeln('==================');
    term.writeln('');

    // Keep session readiness in this callback scope so input sees changes
    // immediately, without capturing the initial React state.
    let sessionReady = false;
    const openSession = () => {
      if (!serial) return;
      sessionReady = false;
      setStatus('connecting');
      term.writeln(`${t('terminal.connectingTo', { serial })}\r\n`);
      shellSocket.emit('shell:open', { serial });
    };
    const handleReady = () => {
      sessionReady = true;
      setStatus('connected');
      term.focus();
    };
    const handleOutput = (data: { data: string }) => {
      term.write(data.data);
    };
    const handleClose = () => {
      sessionReady = false;
      setStatus('disconnected');
      term.writeln(`\r\n[${t('terminal.sessionEnded')}]`);
    };
    const handleError = (error: { message: string }) => {
      sessionReady = false;
      setStatus('disconnected');
      term.writeln(`\r\n[${t('terminal.connectionError', { message: error.message })}]`);
    };
    const handleDisconnect = () => {
      sessionReady = false;
      setStatus('disconnected');
      term.writeln(`\r\n[${t('terminal.connectionLost')}]`);
    };

    shellSocket.on('connect', openSession);
    shellSocket.on('connect_error', handleError);
    shellSocket.on('disconnect', handleDisconnect);
    shellSocket.on('shell:ready', handleReady);
    shellSocket.on('shell:output', handleOutput);
    shellSocket.on('shell:error', handleError);
    shellSocket.on('shell:close', handleClose);

    // Send input to server
    const input = term.onData((data) => {
      if (sessionReady && shellSocket.connected) {
        shellSocket.emit('shell:input', { data });
      }
    });

    const handleResize = () => fit.fit();
    window.addEventListener('resize', handleResize);

    reconnectRef.current = () => {
      term.clear();
      setStatus('connecting');
      if (shellSocket.connected) openSession();
      else shellSocket.connect();
    };
    setStatus('connecting');
    if (shellSocket.connected) openSession();
    else shellSocket.connect();

    return () => {
      window.removeEventListener('resize', handleResize);
      reconnectRef.current = null;
      sessionReady = false;
      shellSocket.off('connect', openSession);
      shellSocket.off('connect_error', handleError);
      shellSocket.off('disconnect', handleDisconnect);
      shellSocket.off('shell:ready', handleReady);
      shellSocket.off('shell:output', handleOutput);
      shellSocket.off('shell:error', handleError);
      shellSocket.off('shell:close', handleClose);
      if (shellSocket.connected) shellSocket.emit('shell:close');
      shellSocket.disconnect();
      input.dispose();
      term.dispose();
    };
  }, [serial, t]);

  const handleReconnect = () => {
    reconnectRef.current?.();
  };

  const handleScriptUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !serial) return;

    try {
      const result = await uploadScript(serial, file);
      setScriptResults(result.results);
      showToast(t('common.success'), 'success');
    } catch (err: any) {
      showToast(err.message, 'error');
    }

    // Reset file input
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  return (
    <div className="page terminal-page">
      <div className="terminal-header">
        <h2 className="page-title">{t('terminal.title')}</h2>
        <div className="terminal-actions">
          <span className={`connection-status ${connected ? 'online' : ''}`}>
            {t(`terminal.${status}`)}
          </span>
          {status === 'disconnected' && (
            <Button size="sm" onClick={handleReconnect}>{t('terminal.reconnect')}</Button>
          )}
          <Button size="sm" variant="secondary" onClick={() => fileInputRef.current?.click()}>
            {t('terminal.upload')}
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".sh,.txt"
            onChange={handleScriptUpload}
            style={{ display: 'none' }}
          />
        </div>
      </div>

      <div className="terminal-container" ref={termRef} />

      {scriptResults && (
        <div className="script-results">
          <div className="script-results-header">
            <h3>{t('terminal.scriptResults')}</h3>
            <Button size="sm" variant="ghost" onClick={() => setScriptResults(null)}>
              {t('common.close')}
            </Button>
          </div>
          <pre className="script-output mono">
            {scriptResults.map((r, i) => (
              <div key={i}>{r}</div>
            ))}
          </pre>
        </div>
      )}
    </div>
  );
};
