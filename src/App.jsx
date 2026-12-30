import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle, ArrowLeft, Bell, Check, CheckCircle2, ChevronDown, Copy,
  Inbox, KeyRound, LockKeyhole, LogOut, Mail, Plus, RefreshCw, Search,
  Settings, ShieldCheck, Smartphone, Trash2, X
} from "lucide-react";
import { replayAnimation } from "./motion.js";

async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
  const response = await fetch(path, {
    credentials: "same-origin",
    ...options,
    headers
  });
  let data = {};
  try { data = await response.json(); } catch { data = {}; }
  if (!response.ok) throw new Error(data.error || "Не удалось выполнить запрос.");
  return data;
}

function formatDate(value) {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("ru-RU", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

function initials(value) {
  const name = String(value || "").split("@")[0];
  return name.slice(0, 2).toUpperCase() || "EH";
}

function base64ToBytes(value) {
  const padding = "=".repeat((4 - value.length % 4) % 4);
  const normalized = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(normalized);
  return Uint8Array.from([...raw].map((char) => char.charCodeAt(0)));
}

function Toast({ notice, onClose }) {
  if (!notice) return null;
  const isError = notice.type === "error";
  return (
    <div className={"toast animate-toast-in " + (isError ? "toast-error" : "toast-success")} role="status">
      {isError ? <AlertCircle size={18} /> : <CheckCircle2 size={18} />}
      <span>{notice.text}</span>
      <button className="icon-button toast-close" aria-label="Закрыть" onClick={onClose}><X size={16} /></button>
    </div>
  );
}

function EmptyState({ icon: Icon, title, description, action }) {
  return (
    <div className="empty-state animate-fade-in">
      <div className="empty-icon"><Icon size={26} /></div>
      <h3>{title}</h3>
      <p>{description}</p>
      {action || null}
    </div>
  );
}

function EmailRow({ message, onOpen, code, onCopy }) {
  return (
    <div className="email-row-wrap">
      <button className="email-row" onClick={() => onOpen(message)} type="button">
        <div className="avatar">{initials(message.from)}</div>
        <div className="email-content">
          <div className="email-topline">
            <span className="email-sender">{message.from}</span>
            <span className="email-date">{formatDate(message.internalDate || message.receivedAt || message.date)}</span>
          </div>
          <div className="email-subject">{message.subject || "(без темы)"}</div>
          <div className="email-snippet">{message.snippet || message.accountEmail}</div>
          <div className="email-account">{message.accountEmail}</div>
        </div>
        {message.unread ? <span className="unread-dot" aria-label="Непрочитанное" /> : null}
      </button>
      {code ? (
        <div className="code-inline">
          <span className="code-value">{code}</span>
          <button className="copy-button" onClick={() => onCopy(code)} type="button"><Copy size={15} /> Копировать</button>
        </div>
      ) : null}
    </div>
  );
}

function App() {
  const [config, setConfig] = useState(null);
  const [authenticated, setAuthenticated] = useState(false);
  const [password, setPassword] = useState("");
  const [loginBusy, setLoginBusy] = useState(false);
  const [view, setView] = useState("inbox");
  const [accounts, setAccounts] = useState([]);
  const [messages, setMessages] = useState([]);
  const [codes, setCodes] = useState([]);
  const [searchText, setSearchText] = useState("");
  const [searchResults, setSearchResults] = useState([]);
  const [accountFilter, setAccountFilter] = useState("all");
  const [selected, setSelected] = useState(null);
  const [detailBusy, setDetailBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState(null);
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [installPrompt, setInstallPrompt] = useState(null);

  const showNotice = useCallback((text, type = "success") => {
    setNotice({ text, type });
    window.setTimeout(() => setNotice(null), 4200);
  }, []);

  const refreshSession = useCallback(async () => {
    const [status, me] = await Promise.all([api("/api/config"), api("/api/me")]);
    setConfig(status);
    setAuthenticated(me.authenticated);
  }, []);

  const loadAccounts = useCallback(async () => {
    const data = await api("/api/accounts");
    setAccounts(data.accounts || []);
  }, []);

  const loadView = useCallback(async () => {
    if (!authenticated) return;
    setLoading(true);
    try {
      if (view === "inbox") {
        const [accountData, inboxData] = await Promise.all([api("/api/accounts"), api("/api/inbox")]);
        setAccounts(accountData.accounts || []);
        setMessages(inboxData.messages || []);
      } else if (view === "codes") {
        const [accountData, codeData] = await Promise.all([api("/api/accounts"), api("/api/codes")]);
        setAccounts(accountData.accounts || []);
        setCodes(codeData.codes || []);
      } else if (view === "accounts") {
        await loadAccounts();
      }
    } catch (error) {
      showNotice(error.message, "error");
    } finally {
      setLoading(false);
    }
  }, [authenticated, view, loadAccounts, showNotice]);

  useEffect(() => {
    refreshSession().catch((error) => showNotice(error.message, "error"));
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
    const handleInstall = (event) => {
      event.preventDefault();
      setInstallPrompt(event);
    };
    window.addEventListener("beforeinstallprompt", handleInstall);
    const params = new URLSearchParams(window.location.search);
    if (params.get("connected") === "1") showNotice("Gmail-аккаунт подключён.");
    if (params.get("error")) showNotice("Не удалось завершить подключение Google. Проверь OAuth-настройки.", "error");
    if (params.has("connected") || params.has("error")) window.history.replaceState({}, "", "/");
    return () => window.removeEventListener("beforeinstallprompt", handleInstall);
  }, [refreshSession, showNotice]);

  useEffect(() => {
    if (!authenticated) return;
    loadView();
    if ("serviceWorker" in navigator && "PushManager" in window) {
      navigator.serviceWorker.ready
        .then((registration) => registration.pushManager.getSubscription())
        .then((subscription) => setPushEnabled(Boolean(subscription)))
        .catch(() => setPushEnabled(false));
    }
  }, [authenticated, loadView]);

  const visibleMessages = useMemo(() => {
    if (accountFilter === "all") return messages;
    return messages.filter((message) => message.accountId === accountFilter);
  }, [messages, accountFilter]);

  async function handleLogin(event) {
    event.preventDefault();
    setLoginBusy(true);
    try {
      await api("/api/login", { method: "POST", body: JSON.stringify({ password }) });
      setAuthenticated(true);
      setPassword("");
    } catch (error) {
      showNotice(error.message, "error");
    } finally {
      setLoginBusy(false);
    }
  }

  async function handleLogout() {
    try {
      await api("/api/logout", { method: "POST" });
      setAuthenticated(false);
      setAccounts([]);
      setMessages([]);
      setCodes([]);
    } catch (error) {
      showNotice(error.message, "error");
    }
  }

  async function openMessage(message) {
    setDetailBusy(true);
    try {
      const data = await api("/api/messages/" + encodeURIComponent(message.accountId) + "/" + encodeURIComponent(message.id));
      setSelected(data.message);
    } catch (error) {
      showNotice(error.message, "error");
    } finally {
      setDetailBusy(false);
    }
  }

  async function runSearch(event) {
    event.preventDefault();
    const query = searchText.trim();
    if (!query) return;
    setLoading(true);
    try {
      const data = await api("/api/search?q=" + encodeURIComponent(query));
      setSearchResults(data.messages || []);
    } catch (error) {
      showNotice(error.message, "error");
    } finally {
      setLoading(false);
    }
  }

  async function copyCode(code) {
    try {
      await navigator.clipboard.writeText(code);
      showNotice("Код скопирован.");
    } catch {
      showNotice("Не удалось скопировать код. Выдели его вручную.", "error");
    }
  }

  async function disconnectAccount(account) {
    if (!window.confirm("Отключить " + account.email + "?")) return;
    try {
      await api("/api/accounts/" + encodeURIComponent(account.id), { method: "DELETE" });
      showNotice("Аккаунт отключён.");
      await loadAccounts();
    } catch (error) {
      showNotice(error.message, "error");
    }
  }

  async function enablePush() {
    if (!("Notification" in window) || !("PushManager" in window)) {
      return showNotice("Этот браузер не поддерживает push-уведомления.", "error");
    }
    setPushBusy(true);
    try {
      const keyData = await api("/api/push/key");
      const permission = await Notification.requestPermission();
      if (permission !== "granted") throw new Error("Разрешение на уведомления не выдано.");
      const registration = await navigator.serviceWorker.ready;
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: base64ToBytes(keyData.publicKey)
        });
      }
      await api("/api/push/subscribe", { method: "POST", body: JSON.stringify(subscription) });
      setPushEnabled(true);
      showNotice("Уведомления включены.");
    } catch (error) {
      showNotice(error.message, "error");
    } finally {
      setPushBusy(false);
    }
  }

  async function disablePush() {
    setPushBusy(true);
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        await api("/api/push/unsubscribe", { method: "POST", body: JSON.stringify({ endpoint: subscription.endpoint }) });
        await subscription.unsubscribe();
      }
      setPushEnabled(false);
      showNotice("Уведомления отключены.");
    } catch (error) {
      showNotice(error.message, "error");
    } finally {
      setPushBusy(false);
    }
  }

  async function installApp() {
    if (!installPrompt) return;
    installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  }

  const navItems = [
    { id: "inbox", label: "Входящие", icon: Inbox },
    { id: "codes", label: "Коды", icon: KeyRound },
    { id: "search", label: "Поиск", icon: Search },
    { id: "accounts", label: "Аккаунты", icon: Mail },
    { id: "settings", label: "Настройки", icon: Settings }
  ];

  if (!config) {
    return <div className="boot-screen"><div className="spinner" /><span>Запуск Email Hub</span></div>;
  }

  if (!config.appPasswordConfigured) {
    return (
      <div className="setup-screen">
        <div className="login-card animate-fade-in">
          <div className="brand-mark"><Mail size={28} /></div>
          <div className="eyebrow">EMAIL HUB / ПЕРВЫЙ ЗАПУСК</div>
          <h1>Нужна настройка доступа</h1>
          <p>Перед использованием добавь обязательные секреты в разделе Variables / Secrets проекта Amvera. Пока пароль защиты не задан, вход закрыт.</p>
          <div className="setup-list">
            <span><LockKeyhole size={16} /> APP_PASSWORD</span>
            <span><ShieldCheck size={16} /> SESSION_SECRET</span>
            <span><ShieldCheck size={16} /> TOKEN_ENCRYPTION_KEY</span>
          </div>
          <p className="fine-print">Секреты не нужно отправлять в чат или сохранять в GitHub.</p>
        </div>
      </div>
    );
  }

  if (!authenticated) {
    return (
      <div className="setup-screen">
        <div className="login-card animate-fade-in">
          <div className="brand-mark"><Mail size={28} /></div>
          <div className="eyebrow">EMAIL HUB / PRIVATE MAIL</div>
          <h1>Вход в почту</h1>
          <p>Личный почтовый центр. Введи пароль, заданный в секретах Amvera.</p>
          <form onSubmit={handleLogin} className="login-form">
            <label htmlFor="app-password">Пароль приложения</label>
            <input id="app-password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required placeholder="Введи пароль" />
            <button className="primary-button full-width" disabled={loginBusy}>
              {loginBusy ? <span className="spinner sm" /> : <LockKeyhole size={17} />}
              Войти
            </button>
          </form>
          <div className="fine-print"><ShieldCheck size={14} /> Сессия защищена HttpOnly cookie.</div>
        </div>
      </div>
    );
  }

  const currentTitle = navItems.find((item) => item.id === view)?.label || "Входящие";

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark small"><Mail size={21} /></div>
          <div><strong>Email Hub</strong><span>PRIVATE WORKSPACE</span></div>
        </div>
        <div className="sidebar-label">ПОЧТА</div>
        <nav className="side-nav">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button key={item.id} className={"nav-item " + (view === item.id ? "active" : "")} onClick={(event) => { replayAnimation(event.currentTarget); setView(item.id); }} type="button">
                <Icon className="nav-icon" size={19} />
                <span>{item.label}</span>
                {item.id === "accounts" && accounts.length > 0 ? <span className="nav-count">{accounts.length}</span> : null}
              </button>
            );
          })}
        </nav>
        <div className="sidebar-bottom">
          <div className="secure-card"><ShieldCheck size={18} /><div><strong>Доступ защищён</strong><span>Google OAuth · read-only</span></div></div>
          <button className="nav-item logout-item" onClick={handleLogout}><LogOut size={18} /><span>Выйти</span></button>
        </div>
      </aside>

      <main className="main-panel">
        <header className="topbar">
          <div className="topbar-title">
            <div className="eyebrow">EMAIL HUB / WORKSPACE</div>
            <h1>{currentTitle}</h1>
          </div>
          <div className="topbar-actions">
            {installPrompt ? <button className="secondary-button install-button" onClick={installApp}><Smartphone size={16} /> Установить</button> : null}
            <button className="icon-button refresh-button" title="Обновить" onClick={loadView} disabled={loading}><RefreshCw size={18} className={loading ? "spin-icon" : ""} /></button>
            <div className="user-chip"><span className="user-avatar">EH</span><span>Мой центр</span></div>
          </div>
        </header>

        {!config.googleConfigured ? (
          <div className="warning-banner"><AlertCircle size={18} /><div><strong>Google OAuth ещё не настроен</strong><span>Добавь GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET и GOOGLE_REDIRECT_URI в секреты Amvera.</span></div></div>
        ) : null}

        {view === "inbox" ? (
          <section className="content-view animate-fade-in">
            <div className="section-heading">
              <div><div className="eyebrow">ALL CONNECTED MAILBOXES</div><h2>Последние письма</h2><p>Одна лента из подключённых Gmail-аккаунтов.</p></div>
              <div className="heading-actions">
                <select className="filter-select" value={accountFilter} onChange={(event) => setAccountFilter(event.target.value)}>
                  <option value="all">Все аккаунты</option>
                  {accounts.map((account) => <option value={account.id} key={account.id}>{account.email}</option>)}
                </select>
              </div>
            </div>
            <div className="summary-strip">
              <div className="summary-tile"><Inbox size={18} /><span>Аккаунты</span><strong>{accounts.length}</strong></div>
              <div className="summary-tile"><Mail size={18} /><span>Писем в ленте</span><strong>{visibleMessages.length}</strong></div>
              <div className="summary-tile"><KeyRound size={18} /><span>Быстрый доступ</span><strong>Коды</strong></div>
            </div>
            <div className="list-card">
              <div className="list-card-header"><strong>Входящие</strong><span>{visibleMessages.length} писем</span></div>
              {loading ? <div className="loading-state"><div className="spinner" /><span>Загружаю письма…</span></div> : visibleMessages.length ? visibleMessages.map((message) => <EmailRow key={message.accountId + message.id} message={message} onOpen={openMessage} />) : (
                <EmptyState icon={Inbox} title="Пока нет писем" description={accounts.length ? "В выбранных аккаунтах нет писем во входящих." : "Подключи Gmail-аккаунт. Все письма появятся здесь."} action={<button className="secondary-button" onClick={() => setView("accounts")}><Plus size={16} /> Подключить Gmail</button>} />
              )}
            </div>
          </section>
        ) : null}

        {view === "codes" ? (
          <section className="content-view animate-fade-in">
            <div className="section-heading"><div><div className="eyebrow">ONE-TIME PASSWORDS</div><h2>Коды подтверждения</h2><p>Недавние письма с одноразовыми кодами за последние 7 дней.</p></div><div className="code-stat"><KeyRound size={20} /><strong>{codes.length}</strong><span>найдено</span></div></div>
            <div className="list-card">
              <div className="list-card-header"><strong>Найденные коды</strong><span>Поиск по всем аккаунтам</span></div>
              {loading ? <div className="loading-state"><div className="spinner" /><span>Ищу коды…</span></div> : codes.length ? codes.map((code) => (
                <div className="code-row" key={code.accountId + code.id}>
                  <div className="code-row-main"><div className="code-symbol"><KeyRound size={18} /></div><div className="code-meta"><strong>{code.subject}</strong><span>{code.sender}</span><small>{code.accountEmail} · {formatDate(code.receivedAt)}</small></div></div>
                  <div className="code-actions"><code>{code.code}</code><button className="copy-button" onClick={() => copyCode(code.code)}><Copy size={15} /> Копировать</button><button className="icon-button" title="Открыть письмо" onClick={() => openMessage({ accountId: code.accountId, id: code.messageId })}><ChevronDown size={17} /></button></div>
                </div>
              )) : <EmptyState icon={KeyRound} title="Коды пока не найдены" description="Подключи почтовые аккаунты или обнови список позже. Поиск берёт только свежие письма с признаками проверки или подтверждения." action={<button className="secondary-button" onClick={loadView}><RefreshCw size={15} /> Повторить поиск</button>} />}
            </div>
          </section>
        ) : null}

        {view === "search" ? (
          <section className="content-view animate-fade-in">
            <div className="section-heading"><div><div className="eyebrow">SEARCH ACROSS ACCOUNTS</div><h2>Поиск писем</h2><p>Ищи отправителя, тему или фразу в Gmail. Можно использовать операторы Gmail, например from: и newer_than:.</p></div></div>
            <form className="search-form" onSubmit={runSearch}><Search size={20} /><input value={searchText} onChange={(event) => setSearchText(event.target.value)} placeholder="Например: код подтверждения или from:google" /><button className="primary-button" disabled={!searchText.trim() || loading}>{loading ? <span className="spinner sm" /> : <Search size={17} />} Найти</button></form>
            <div className="list-card">
              <div className="list-card-header"><strong>Результаты</strong><span>{searchResults.length} писем</span></div>
              {loading ? <div className="loading-state"><div className="spinner" /><span>Ищу по всем аккаунтам…</span></div> : searchResults.length ? searchResults.map((message) => <EmailRow key={message.accountId + message.id} message={message} onOpen={openMessage} />) : <EmptyState icon={Search} title="Начни поиск" description="Результаты будут собраны из всех подключённых Gmail-аккаунтов." />}
            </div>
          </section>
        ) : null}

        {view === "accounts" ? (
          <section className="content-view animate-fade-in">
            <div className="section-heading"><div><div className="eyebrow">CONNECTED MAILBOXES</div><h2>Почтовые аккаунты</h2><p>Подключай Gmail через официальное окно Google. Пароли почты приложение не запрашивает.</p></div><button className="primary-button" onClick={() => window.location.assign("/api/auth/google/start")} disabled={!config.googleConfigured || !config.encryptionConfigured}><Plus size={17} /> Подключить Gmail</button></div>
            {!config.encryptionConfigured ? <div className="warning-banner"><AlertCircle size={18} /><div><strong>Шифрование ещё не настроено</strong><span>Укажи TOKEN_ENCRYPTION_KEY в секретах Amvera перед подключением аккаунтов.</span></div></div> : null}
            <div className="account-grid">
              {accounts.map((account) => (
                <div className="account-card" key={account.id}>
                  <div className="account-icon"><Mail size={21} /></div>
                  <div className="account-details"><strong>{account.email}</strong><span>Подключён {formatDate(account.created_at)}</span><small>Gmail API · только чтение</small></div>
                  <button className="icon-button danger-icon" title="Отключить" onClick={() => disconnectAccount(account)}><Trash2 size={17} /></button>
                </div>
              ))}
              {!accounts.length ? <EmptyState icon={Mail} title="Нет подключённых аккаунтов" description="Добавь первый Gmail. Можно подключить и остальные адреса, не добавляя их в приложение Gmail." action={<button className="primary-button" onClick={() => window.location.assign("/api/auth/google/start")} disabled={!config.googleConfigured || !config.encryptionConfigured}><Plus size={16} /> Подключить Gmail</button>} /> : null}
            </div>
            <div className="security-note"><ShieldCheck size={18} /><div><strong>Доступ только для чтения</strong><p>Email Hub запрашивает gmail.readonly. Приложение не может отправлять, удалять или изменять письма.</p></div></div>
          </section>
        ) : null}

        {view === "settings" ? (
          <section className="content-view animate-fade-in">
            <div className="section-heading"><div><div className="eyebrow">APP PREFERENCES</div><h2>Настройки</h2><p>Управление уведомлениями и установкой на телефон.</p></div></div>
            <div className="settings-card">
              <div className="settings-icon"><Bell size={20} /></div>
              <div className="settings-copy"><strong>Новые письма</strong><p>Уведомления приходят через браузер, когда сервер обнаруживает новое письмо. Проверка выполняется примерно раз в три минуты.</p><small>{config.pushConfigured ? "Push настроен на сервере." : "На сервере ещё не заданы VAPID-ключи."}</small></div>
              <button className={pushEnabled ? "secondary-button" : "primary-button"} onClick={pushEnabled ? disablePush : enablePush} disabled={pushBusy || !config.pushConfigured}>
                {pushBusy ? <span className="spinner sm" /> : pushEnabled ? <Check size={16} /> : <Bell size={16} />}
                {pushEnabled ? "Отключить" : "Включить"}
              </button>
            </div>
            <div className="settings-card">
              <div className="settings-icon"><Smartphone size={20} /></div>
              <div className="settings-copy"><strong>Установить на Android</strong><p>Открой Email Hub в Chrome и выбери «Установить приложение» или «Добавить на главный экран».</p><small>Это PWA, работает как отдельное приложение на телефоне.</small></div>
              {installPrompt ? <button className="secondary-button" onClick={installApp}>Установить</button> : <span className="settings-status">PWA</span>}
            </div>
            <div className="security-note"><ShieldCheck size={18} /><div><strong>Безопасность</strong><p>Токены Google шифруются на сервере. Не сохраняй секреты в GitHub и не передавай пароль приложения другим людям.</p></div></div>
          </section>
        ) : null}
      </main>

      <nav className="mobile-nav">
        {navItems.map((item) => {
          const Icon = item.icon;
          return <button key={item.id} className={"mobile-nav-item " + (view === item.id ? "active" : "")} onClick={(event) => { replayAnimation(event.currentTarget); setView(item.id); }}><Icon className="nav-icon" size={20} /><span>{item.label}</span></button>;
        })}
      </nav>

      {selected ? (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelected(null); }}>
          <section className="message-modal animate-fade-in" role="dialog" aria-modal="true" aria-label="Просмотр письма">
            <header className="modal-header"><button className="icon-button" onClick={() => setSelected(null)}><ArrowLeft size={19} /></button><div><div className="eyebrow">EMAIL MESSAGE</div><strong>Письмо</strong></div><button className="icon-button" onClick={() => setSelected(null)}><X size={19} /></button></header>
            <div className="message-detail">
              <h2>{selected.subject}</h2>
              <div className="message-sender"><div className="avatar">{initials(selected.from)}</div><div><strong>{selected.from}</strong><span>{selected.accountEmail} · {formatDate(selected.internalDate || selected.date)}</span></div></div>
              <div className="message-body">{selected.bodyText || selected.snippet || "В этом письме нет текстового содержимого."}</div>
            </div>
          </section>
        </div>
      ) : detailBusy ? (
        <div className="modal-backdrop"><div className="detail-loading"><div className="spinner" /><span>Открываю письмо…</span></div></div>
      ) : null}

      <Toast notice={notice} onClose={() => setNotice(null)} />
    </div>
  );
}

export default App;