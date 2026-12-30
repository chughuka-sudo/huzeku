self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { title: "Новое письмо", body: event.data ? event.data.text() : "" };
  }

  const title = payload.title || "Email Hub";
  const options = {
    body: payload.body || "Получено новое письмо",
    icon: "/icon.svg",
    badge: "/icon.svg",
    tag: payload.tag || "email-hub-new-mail",
    data: { url: payload.url || "/" },
    renotify: true
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = event.notification.data && event.notification.data.url
    ? event.notification.data.url
    : "/";
  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      for (const client of windows) {
        if ("focus" in client) {
          client.navigate(target);
          return client.focus();
        }
      }
      return clients.openWindow(target);
    })
  );
});