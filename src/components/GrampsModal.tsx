import {useEffect, useState} from 'react';
import {Check, RotateCcw, Trash2, Upload, X} from 'lucide-react';
import type {GenealogyDataset, GrampsSession, UserRole} from '../types/genealogy';
import {
  authenticateGrampsWeb,
  clearGrampsMediaCache,
  clearSavedGrampsSession,
  fetchFromGrampsWeb,
  loadSavedGrampsPrefs,
  loadSavedGrampsSession,
  normalizeBaseUrl,
  parseImportedDataset,
  saveGrampsPrefs,
  saveGrampsRefreshSession,
  type RememberSessionMode,
} from '../services/grampsClient';
import {
  clearCachedMediaThumbnails,
  countCachedMediaThumbnails,
} from '../services/mediaCache';

interface GrampsModalProps {
  sourceLabel: string;
  role: UserRole;
  activeSession: GrampsSession | null;
  pendingCount?: number;
  onPushPending?: (sessionOverride?: GrampsSession) => Promise<void>;
  onChangeRole: (role: UserRole) => void;
  onLoadDataset: (dataset: GenealogyDataset, session?: GrampsSession) => void;
  onDisconnect: () => void;
  onResetSample: () => void;
  onClose: () => void;
}

export function GrampsModal({
  sourceLabel,
  role,
  activeSession,
  pendingCount = 0,
  onPushPending,
  onChangeRole,
  onLoadDataset,
  onDisconnect,
  onResetSample,
  onClose,
}: GrampsModalProps) {
  const savedPrefs = loadSavedGrampsPrefs();
  const savedSession = loadSavedGrampsSession();
  const [baseUrl, setBaseUrl] = useState(
    activeSession?.baseUrl || savedSession?.baseUrl || savedPrefs?.baseUrl || 'https://localhost'
  );
  const [username, setUsername] = useState(savedPrefs?.username || '');
  const [password, setPassword] = useState('');
  const [token, setToken] = useState('');
  const [rememberMode, setRememberMode] = useState<RememberSessionMode>(
    () => savedSession?.mode || savedPrefs?.rememberMode || 'off'
  );
  const [cachedPhotoCount, setCachedPhotoCount] = useState<number>(0);
  const [loading, setLoading] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [status, setStatus] = useState<{kind: 'ok' | 'err'; text: string} | null>(null);

  useEffect(() => {
    let active = true;
    countCachedMediaThumbnails()
      .then((n) => {
        if (active) setCachedPhotoCount(n);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setProgressText('Authenticating…');
    setStatus(null);
    try {
      const cleanUrl = normalizeBaseUrl(baseUrl);
      let activeToken = token.trim();
      let activeRefreshToken = activeSession?.refreshToken;

      if (!activeToken && username.trim() && password) {
        const auth = await authenticateGrampsWeb(cleanUrl, username.trim(), password);
        activeToken = auth.accessToken;
        activeRefreshToken = auth.refreshToken;
      } else if (!activeToken && activeSession && activeSession.baseUrl === cleanUrl) {
        activeToken = activeSession.token;
        activeRefreshToken = activeSession.refreshToken;
      }

      const nextSession: GrampsSession = {
        baseUrl: cleanUrl,
        token: activeToken,
        refreshToken: activeRefreshToken,
        lastRefreshedAt: Date.now(),
      };

      // If there are unsynced local edits, push them BEFORE pulling fresh data so nothing is lost!
      if (pendingCount > 0 && onPushPending) {
        setProgressText(`Pushing ${pendingCount} pending change${pendingCount === 1 ? '' : 's'}…`);
        await onPushPending(nextSession);
      }

      const dataset = await fetchFromGrampsWeb(
        cleanUrl,
        nextSession.token,
        (msg) => setProgressText(msg),
        nextSession.refreshToken,
        (fresh) => {
          nextSession.token = fresh;
          nextSession.lastRefreshedAt = Date.now();
        }
      );
      clearGrampsMediaCache();
      saveGrampsRefreshSession(
        cleanUrl,
        nextSession.refreshToken,
        nextSession.refreshToken ? rememberMode : 'off'
      );
      saveGrampsPrefs({
        baseUrl: cleanUrl,
        username: username.trim() || savedPrefs?.username || '',
        rememberMode,
        wasConnected: true,
        lastConnectedAt: Date.now(),
      });
      onLoadDataset(dataset, nextSession);
      setPassword('');
      setToken('');
      const noteCount = dataset.notesCatalog?.length || 0;
      const mediaCount = dataset.grampsMedia?.length || 0;
      const warningsText = dataset.syncWarnings?.length
        ? ` Warning: ${dataset.syncWarnings.join(' | ')}`
        : '';
      const rememberNote =
        nextSession.refreshToken && rememberMode === 'device'
          ? ' Saved refresh token to auto-reconnect across reloads.'
          : nextSession.refreshToken && rememberMode === 'tab'
          ? ' Saved refresh token until this tab closes.'
          : nextSession.refreshToken
          ? ' Auto-refresh keeps your session alive while this tab stays open.'
          : rememberMode !== 'off'
          ? ' Note: could not save sign-in across reloads because no refresh token was returned (sign in with username & password instead of a pasted token).'
          : '';
      setStatus({
        kind: dataset.syncWarnings?.length ? 'err' : 'ok',
        text: `Loaded ${dataset.people.length} people, ${dataset.events.length} events, ${dataset.places.length} places, ${noteCount} notes, and ${mediaCount} images from Gramps Web.${rememberNote}${warningsText}`,
      });
    } catch (err) {
      setStatus({
        kind: 'err',
        text:
          err instanceof Error
            ? `${err.message} (Ensure CORS allows this browser origin, or import a Gramps JSON export below.)`
            : 'Unable to reach Gramps Web API.',
      });
    } finally {
      setLoading(false);
      setProgressText('');
    }
  };

  const handleJsonImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setStatus(null);
    const reader = new FileReader();
    reader.onload = () => {
      try {
        if (typeof reader.result !== 'string') return;
        const ds = parseImportedDataset(reader.result);
        onLoadDataset(ds);
        setStatus({
          kind: 'ok',
          text: `Imported ${ds.people.length} people and ${ds.events.length} events from ${file.name}.`,
        });
      } catch (err) {
        setStatus({
          kind: 'err',
          text: err instanceof Error ? err.message : 'Invalid JSON file.',
        });
      }
    };
    reader.readAsText(file);
  };

  return (
    <div
      className="fixed inset-0 z-[1000] bg-black/35 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-lg bg-white border border-[#D8D4C9] rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-[#E4E1D9] flex items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-xl font-semibold text-[#1B1E23]">
              Gramps Web & Data Source
            </h2>
            <p className="text-xs text-[#5C616B] mt-0.5">
              Active: {sourceLabel}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-[#5C616B] hover:text-[#1B1E23] cursor-pointer"
            aria-label="Close dialog"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5 text-xs">
          {pendingCount > 0 && (
            <div className="px-3.5 py-2.5 rounded-md border bg-[#FFFBF2] border-[#E2CFA8] text-[#7A5316] flex items-center justify-between gap-3">
              <span>
                <strong>
                  {pendingCount} unsynced {pendingCount === 1 ? 'change' : 'changes'}
                </strong>{' '}
                saved locally. Reconnecting below will push them to Gramps before re-syncing.
              </span>
              {activeSession && onPushPending && (
                <button
                  type="button"
                  disabled={loading}
                  onClick={async () => {
                    setLoading(true);
                    setProgressText('Pushing pending changes…');
                    try {
                      await onPushPending();
                      setStatus({kind: 'ok', text: 'Pushed pending changes to Gramps Web.'});
                    } catch (err) {
                      setStatus({
                        kind: 'err',
                        text: err instanceof Error ? err.message : 'Failed to push pending changes.',
                      });
                    } finally {
                      setLoading(false);
                      setProgressText('');
                    }
                  }}
                  className="px-2.5 py-1 rounded bg-[#8A601E] text-white font-medium whitespace-nowrap cursor-pointer disabled:opacity-60"
                >
                  Retry now
                </button>
              )}
            </div>
          )}

          {!activeSession && savedPrefs?.wasConnected && !status && (
            <div className="px-3.5 py-2 rounded-md border bg-[#EEF2F6] border-[#C6D2E0] text-[#1E3A5F]">
              Last connected to{' '}
              <span className="font-mono-nums font-medium">{savedPrefs.baseUrl}</span>.
              {savedSession
                ? ' Click Sync to pull the latest changes.'
                : ' Sign in again to reconnect (choose “Across reloads” below to stay signed in).'}
            </div>
          )}

          {status && (
            <div
              className={`px-3.5 py-2.5 rounded-md border flex items-start gap-2 ${
                status.kind === 'ok'
                  ? 'bg-[#F0F7F3] border-[#C5DDD0] text-[#2B6247]'
                  : 'bg-[#FDF2F2] border-[#F2D1D1] text-[#8C3B3B]'
              }`}
            >
              {status.kind === 'ok' && <Check className="w-3.5 h-3.5 mt-0.5 shrink-0" />}
              <span>{status.text}</span>
            </div>
          )}

          {/* Privilege level toggle */}
          <div className="flex items-center justify-between py-2.5 px-3.5 bg-[#FAF9F5] border border-[#E4E1D9] rounded-md">
            <div>
              <div className="font-medium text-[#1B1E23]">Editing privileges</div>
              <div className="text-[11px] text-[#5C616B]">
                Double-clicking events respects your selected role.
              </div>
            </div>
            <div className="flex items-center gap-1 p-0.5 bg-[#EAE7DF] rounded">
              <button
                type="button"
                onClick={() => onChangeRole('viewer')}
                className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer ${
                  role === 'viewer'
                    ? 'bg-white text-[#1B1E23] shadow-xs'
                    : 'text-[#5C616B]'
                }`}
              >
                Viewer
              </button>
              <button
                type="button"
                onClick={() => onChangeRole('editor')}
                className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer ${
                  role === 'editor'
                    ? 'bg-white text-[#1E3A5F] shadow-xs'
                    : 'text-[#5C616B]'
                }`}
              >
                Editor
              </button>
            </div>
          </div>

          {/* Live Gramps Web API Form */}
          <form onSubmit={handleConnect} className="space-y-3">
            <div className="font-semibold text-sm text-[#1B1E23]">
              Connect to Gramps Web API
            </div>
            <div>
              <label className="block text-[#5C616B] mb-1">Server base URL</label>
              <input
                type="url"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://gramps.yourdomain.org"
                required
                className="w-full h-9 px-3 border border-[#D8D4C9] rounded-md font-mono-nums focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[#5C616B] mb-1">Username</label>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Optional if using token"
                  className="w-full h-9 px-3 border border-[#D8D4C9] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                />
              </div>
              <div>
                <label className="block text-[#5C616B] mb-1">Password</label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full h-9 px-3 border border-[#D8D4C9] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                />
              </div>
            </div>

            <div>
              <label className="block text-[#5C616B] mb-1">
                Or paste JWT access token (kept in memory only)
              </label>
              <input
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="eyJhbGciOi…"
                className="w-full h-9 px-3 font-mono-nums border border-[#D8D4C9] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
              />
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2.5 bg-[#FAF9F5] border border-[#E4E1D9] rounded-md">
              <div className="min-w-0">
                <div className="font-medium text-[#1B1E23]">Keep signed in</div>
                <div className="text-[10.5px] text-[#5C616B]">
                  Saves refresh token only (never your password). Avoid on shared computers.
                </div>
              </div>
              <select
                value={rememberMode}
                onChange={(e) => {
                  const next = e.target.value as RememberSessionMode;
                  setRememberMode(next);
                  saveGrampsPrefs({
                    baseUrl: baseUrl.trim() || savedPrefs?.baseUrl || 'https://localhost',
                    username: username.trim() || savedPrefs?.username || '',
                    rememberMode: next,
                    wasConnected: Boolean(activeSession || savedPrefs?.wasConnected),
                    lastConnectedAt: savedPrefs?.lastConnectedAt,
                  });
                  if (activeSession?.refreshToken) {
                    saveGrampsRefreshSession(
                      activeSession.baseUrl,
                      activeSession.refreshToken,
                      next
                    );
                  } else if (next === 'off') {
                    clearSavedGrampsSession();
                  }
                }}
                className="h-8 px-2 bg-white border border-[#D8D4C9] rounded text-[11px] font-medium text-[#1B1E23] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F] shrink-0"
              >
                <option value="off">Memory only (default)</option>
                <option value="tab">Until tab closes</option>
                <option value="device">Across reloads (dev only)</option>
              </select>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              {activeSession ? (
                <button
                  type="button"
                  onClick={() => {
                    clearGrampsMediaCache();
                    clearSavedGrampsSession();
                    saveGrampsPrefs({
                      baseUrl: baseUrl.trim() || savedPrefs?.baseUrl || 'https://localhost',
                      username: username.trim() || savedPrefs?.username || '',
                      rememberMode,
                      wasConnected: false,
                      lastConnectedAt: savedPrefs?.lastConnectedAt,
                    });
                    onDisconnect();
                    setStatus({
                      kind: 'ok',
                      text: 'Disconnected and cleared any saved sign-in token. Local archive and cached thumbnails remain available.',
                    });
                  }}
                  className="text-[#8C3B3B] hover:underline font-medium cursor-pointer"
                >
                  Disconnect session
                </button>
              ) : (
                <span className="text-[11px] text-[#8A8F99]">
                  {progressText || 'Username + password enables silent token refresh.'}
                </span>
              )}
              <button
                type="submit"
                disabled={loading}
                className="px-4 py-2 rounded-md bg-[#1E3A5F] hover:bg-[#162C49] disabled:opacity-60 text-white font-medium cursor-pointer"
              >
                {loading
                  ? progressText || 'Connecting…'
                  : activeSession
                  ? 'Re-sync Gramps Web'
                  : 'Sync from Gramps Web'}
              </button>
            </div>
          </form>

          {/* Local JSON import & reset */}
          <div className="pt-4 border-t border-[#E4E1D9] flex flex-wrap items-center justify-between gap-3">
            <label className="px-3.5 py-2 rounded-md border border-[#D8D4C9] bg-white hover:bg-[#FAF9F5] text-[#1B1E23] font-medium inline-flex items-center gap-1.5 cursor-pointer">
              <Upload className="w-3.5 h-3.5 text-[#1E3A5F]" />
              <span>Import Gramps / ChronoAtlas JSON</span>
              <input
                type="file"
                accept=".json,application/json"
                onChange={handleJsonImport}
                className="sr-only"
              />
            </label>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                disabled={cachedPhotoCount === 0}
                onClick={async () => {
                  await clearCachedMediaThumbnails();
                  clearGrampsMediaCache();
                  setCachedPhotoCount(0);
                  setStatus({
                    kind: 'ok',
                    text: 'Cleared locally cached photo thumbnails.',
                  });
                }}
                className="px-2.5 py-2 text-[#5C616B] hover:text-[#8C3B3B] disabled:opacity-45 inline-flex items-center gap-1 cursor-pointer"
                title="Clear compressed offline photo thumbnails stored in this browser"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear photo cache ({cachedPhotoCount})</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onResetSample();
                  setStatus({
                    kind: 'ok',
                    text: 'Restored sample Alder & Finch family archive.',
                  });
                }}
                className="px-3 py-2 text-[#5C616B] hover:text-[#1B1E23] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset sample data</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
