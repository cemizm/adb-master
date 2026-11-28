import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppInstallerStore } from '../../store/app-installer.store';
import { getCatalog, installApk, installFromCatalog, installFromUrl } from '../../api/apps.api';
import { CatalogApp, CatalogResult } from '../../types/app';
import { Button } from '../common/Button';
import { Spinner } from '../common/Spinner';
import './AppInstaller.css';

type Source = 'catalog' | 'url' | 'upload';
interface InstallResult {
  serial: string;
  state: 'waiting' | 'uploading' | 'installing' | 'downloading' | 'success' | 'error';
  percent?: number;
  message?: string;
}
const size = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export const AppInstaller: React.FC = () => {
  const { t } = useTranslation();
  const { targets, close, installed } = useAppInstallerStore();
  const [source, setSource] = useState<Source>('catalog');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [page, setPage] = useState(1);
  const [catalog, setCatalog] = useState<CatalogResult | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [retry, setRetry] = useState(0);
  const [selected, setSelected] = useState<CatalogApp | null>(null);
  const [url, setUrl] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [results, setResults] = useState<InstallResult[]>([]);
  const dialogRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const open = targets.length > 0;

  useEffect(() => {
    if (busy) bodyRef.current?.scrollTo({ top: 0 });
  }, [busy]);

  useEffect(() => {
    if (!open) return;
    previousFocus.current = document.activeElement as HTMLElement;
    dialogRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busyRef.current) close();
      if (event.key !== 'Tab') return;
      const elements = dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href]');
      if (!elements?.length) return;
      const first = elements[0];
      const last = elements[elements.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialogRef.current)) {
        event.preventDefault(); first.focus();
      }
    };
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (busyRef.current) { event.preventDefault(); event.returnValue = ''; }
    };
    document.addEventListener('keydown', onKey);
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('beforeunload', beforeUnload);
      previousFocus.current?.focus();
    };
  }, [open, close]);

  useEffect(() => {
    if (!open || source !== 'catalog') return;
    let active = true;
    setCatalogLoading(true);
    setCatalogError('');
    const timer = setTimeout(() => {
      getCatalog(query, category, page)
        .then((data) => { if (active) setCatalog(data); })
        .catch((reason: Error) => { if (active) setCatalogError(reason.message); })
        .finally(() => { if (active) setCatalogLoading(false); });
    }, 300);
    return () => { active = false; clearTimeout(timer); };
  }, [open, source, query, category, page, retry]);

  const changeSource = (next: Source) => {
    setSource(next); setError(''); setResults([]);
  };

  const chooseFile = (candidate?: File) => {
    if (!candidate || busyRef.current) return;
    setError(''); setResults([]); setFile(null);
    if (!/\.apk$/i.test(candidate.name) || candidate.size === 0 || candidate.size > 500 * 1024 * 1024) {
      setError(t('installer.invalidFile')); return;
    }
    setFile(candidate);
  };

  const install = async (failedOnly = false) => {
    if (busyRef.current) return;
    setError('');
    if (source === 'url') {
      try {
        const parsed = new URL(url.trim());
        if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hash) throw new Error();
      } catch { setError(t('installer.invalidUrl')); return; }
    }
    if ((source === 'catalog' && !selected) || (source === 'upload' && !file)) return;
    const serials = failedOnly ? results.filter((result) => result.state === 'error').map((result) => result.serial) : targets.map((device) => device.serial);
    const update = (serial: string, values: Omit<InstallResult, 'serial'>) => setResults((current) => current.map((result) => result.serial === serial ? { serial, ...values } : result));
    setResults((current) => targets.map((device) => serials.includes(device.serial)
      ? { serial: device.serial, state: 'waiting' }
      : current.find((result) => result.serial === device.serial)!));
    busyRef.current = true; setBusy(true);
    let successes = 0;
    try {
      for (const serial of serials) {
        update(serial, { state: source === 'upload' ? 'uploading' : 'downloading', percent: 0 });
        try {
          const result = source === 'catalog'
            ? await installFromCatalog(serial, selected!.packageName)
            : source === 'url'
              ? await installFromUrl(serial, url.trim())
              : await installApk(serial, file!, (percent) => update(serial, { state: percent === 100 ? 'installing' : 'uploading', percent }));
          update(serial, { state: result.success ? 'success' : 'error', message: result.message });
          if (result.success) successes++;
        } catch (reason) {
          update(serial, { state: 'error', message: (reason as Error).message });
        }
      }
    } finally {
      busyRef.current = false; setBusy(false);
      if (successes) installed();
    }
  };

  if (!open) return null;
  const ready = source === 'catalog' ? !!selected : source === 'url' ? !!url.trim() : !!file;
  const completed = results.length > 0 && !busy;
  return (
    <div className="modal-overlay installer-overlay" onClick={() => { if (!busyRef.current) close(); }}>
      <div className="installer" role="dialog" aria-modal="true" aria-labelledby="installer-title" tabIndex={-1} ref={dialogRef} onClick={(event) => event.stopPropagation()}>
        <header className="installer-header">
          <div><h2 id="installer-title">{t('installer.title')}</h2><p>{t('installer.targets')}</p></div>
          <Button variant="ghost" disabled={busy} onClick={close}>{t('common.close')}</Button>
        </header>
        <div className="installer-targets">
          {targets.map((device) => <span key={device.serial} className="installer-target" title={device.serial}>{device.name || device.model} <small>{device.serial}</small></span>)}
        </div>
        <div className="installer-tabs" role="tablist" aria-label={t('installer.source')}>
          {(['catalog', 'url', 'upload'] as const).map((tab) => <button key={tab} role="tab" aria-selected={source === tab} disabled={busy} onClick={() => changeSource(tab)}>{t(`installer.${tab}`)}</button>)}
        </div>
        <div className="installer-body" ref={bodyRef}>
          {results.length > 0 && <div className="installer-results" aria-live="polite">
            {results.map((result) => <div key={result.serial} className={`installer-result ${result.state}`}>
              <strong>{targets.find((device) => device.serial === result.serial)?.name || result.serial}</strong>
              <span>{t(`installer.state.${result.state}`, { percent: result.percent })}</span>
              {(result.state === 'error' || result.state === 'success') && <small>{result.message}</small>}
            </div>)}
          </div>}
          {source === 'catalog' && <>
            <p className="installer-hint">{t('installer.catalogHint')}</p>
            <div className="installer-search">
              <input aria-label={t('installer.search')} placeholder={t('installer.search')} value={query} disabled={busy} onChange={(event) => { setQuery(event.target.value); setPage(1); }} />
              <select aria-label={t('installer.category')} value={category} disabled={busy} onChange={(event) => { setCategory(event.target.value); setPage(1); }}>
                <option value="">{t('installer.allCategories')}</option>
                {catalog?.categories.map((item) => <option key={item}>{item}</option>)}
              </select>
            </div>
            {catalogLoading ? <div className="installer-loading" role="status"><Spinner size={24} /><span>{t('installer.loadingCatalog')}</span></div>
              : catalogError ? <div className="installer-error" role="alert">{catalogError} <Button variant="secondary" size="sm" onClick={() => setRetry((value) => value + 1)}>{t('installer.retry')}</Button></div>
              : <>
                <div className="installer-catalog">
                  {catalog?.apps.map((app) => <article className={`catalog-card ${selected?.packageName === app.packageName ? 'chosen' : ''}`} key={app.packageName}>
                    <div className="catalog-app-heading"><span className="catalog-monogram" aria-hidden="true">{app.name.slice(0, 1).toUpperCase()}</span><div><h3>{app.name}</h3><small>{app.versionName} · {size(app.sizeBytes)}</small></div></div>
                    <p>{app.summary}</p><code>{app.packageName}</code>
                    <div className="catalog-card-actions"><a href={app.url} target="_blank" rel="noreferrer">{t('installer.details')}</a><Button size="sm" variant={selected?.packageName === app.packageName ? 'secondary' : 'primary'} disabled={busy} onClick={() => { setSelected(app); setResults([]); }}>{t(selected?.packageName === app.packageName ? 'installer.selected' : 'installer.select')}</Button></div>
                  </article>)}
                </div>
                {catalog?.total === 0 && <p>{t('installer.empty')}</p>}
                {catalog && <div className="installer-pagination"><Button size="sm" variant="secondary" disabled={busy || page === 1} onClick={() => setPage(page - 1)}>{t('installer.previous')}</Button><span>{t('installer.matches', { total: catalog.total, page, pages: Math.max(1, Math.ceil(catalog.total / catalog.pageSize)) })}</span><Button size="sm" variant="secondary" disabled={busy || page * catalog.pageSize >= catalog.total} onClick={() => setPage(page + 1)}>{t('installer.next')}</Button></div>}
              </>}
          </>}
          {source === 'url' && <div className="installer-url">
            <label htmlFor="apk-url">{t('installer.urlLabel')}</label>
            <input id="apk-url" type="url" placeholder="https://example.org/app.apk" value={url} disabled={busy} onChange={(event) => { setUrl(event.target.value); setResults([]); }} />
            <p className="installer-hint">{t('installer.urlHint')}</p>
          </div>}
          {source === 'upload' && <label className={`installer-dropzone ${busy ? 'busy' : ''}`} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); chooseFile(event.dataTransfer.files[0]); }}>
            <span>{t('installer.drop')}</span>
            <input type="file" accept=".apk" aria-label={t('installer.upload')} disabled={busy} onChange={(event) => { chooseFile(event.target.files?.[0]); event.target.value = ''; }} />
            {file && <strong>{file.name} · {size(file.size)}</strong>}
            <small>{t('installer.uploadHint')}</small>
          </label>}
          {error && <p className="installer-error" role="alert">{error}</p>}
        </div>
        <footer className="installer-footer">
          <div><strong>{source === 'catalog' ? selected?.name || t('installer.chooseApp') : source === 'upload' ? file?.name || t('installer.chooseFile') : t('installer.url')}</strong><small>{source === 'catalog' ? t('installer.compatibility') : t('installer.singleApk')}</small></div>
          {completed && results.some((result) => result.state === 'error') && <Button variant="secondary" onClick={() => void install(true)}>{t('installer.retryFailed')}</Button>}
          <Button disabled={busy || !ready || (completed && results.every((result) => result.state === 'success'))} onClick={() => void install()}>{busy ? t('installer.running') : t('installer.install', { count: targets.length })}</Button>
        </footer>
      </div>
    </div>
  );
};
