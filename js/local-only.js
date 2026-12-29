// Import this first in a worker that runs other people's code. MediaPipe reports how it is used to
// Google; here nothing may leave the phone, so only files of this website can be fetched.

const realFetch = self.fetch.bind(self);

self.fetch = (request, options) => {
  const { origin } = new URL(request instanceof Request ? request.url : request, self.location.href);
  if (origin !== self.location.origin) return Promise.reject(new TypeError('Blocked: nothing leaves this device'));
  return realFetch(request, options);
};

for (const name of ['XMLHttpRequest', 'WebSocket', 'EventSource', 'WebTransport']) {
  if (name in self) self[name] = undefined;
}
