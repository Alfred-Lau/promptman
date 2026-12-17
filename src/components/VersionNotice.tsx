'use client';
import { useState, useRef, useEffect } from 'react';
import { X, Sparkles, ScanSearch, Layers, History } from 'lucide-react';
import { useLocale } from '@/lib/i18n';
import highlights from '@/lib/highlights.json';

export function VersionNotice() {
  const { locale } = useLocale();
  const zh = locale === 'zh';
  const [version, setVersion] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    let active = true;
    window.electronAPI
      ?.invoke('app:versionNotice')
      .then((v) => {
        if (active && typeof v === 'string') setVersion(v);
      })
      .catch(console.warn);
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (version && dialog.current && !dialog.current.open)
      dialog.current.showModal();
  }, [version]);
  if (!version) return null;
  const entries =
    version === highlights.version ? highlights[zh ? 'zh' : 'en'] : [];
  return (
    <dialog
      ref={dialog}
      className="pm-release"
      aria-labelledby="pm-release-title"
      onClose={() => {
        setVersion('');
        void window.electronAPI
          ?.invoke('app:versionNotice', version)
          .catch(console.warn);
      }}
    >
      <button
        className="close"
        aria-label={zh ? '关闭' : 'Close'}
        onClick={() => dialog.current?.close()}
      >
        <X size={18} />
      </button>
      <div className="version">
        <Sparkles size={16} />
        PromptMan · v{version}
      </div>
      <h2 id="pm-release-title">
        {entries.length
          ? zh
            ? '这个版本的新功能'
            : 'What’s new'
          : zh
            ? '更新已完成'
            : 'Update complete'}
      </h2>
      {entries.map(([title, body], i) => {
        const Icon = [ScanSearch, Layers, History][i] ?? Sparkles;
        return (
          <article key={title}>
            <i>
              <Icon size={18} />
            </i>
            <div>
              <strong>{title}</strong>
              <p>{body}</p>
            </div>
          </article>
        );
      })}
      <button className="done" onClick={() => dialog.current?.close()}>
        {zh ? '知道了' : 'Got it'}
      </button>
    </dialog>
  );
}
