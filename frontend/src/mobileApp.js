// The Android app opens this same site with "IHATMSApp" added to its user agent.
// In the app only a limited set of screens is offered; the rest stay on the computer.
// (Test on a computer by opening  /?mobileapp=1 .) This limits what is shown. Real access control is the user's role on the server.
let on = false;
try {
  if (new URLSearchParams(location.search).get('mobileapp') === '1') sessionStorage.setItem('mobileapp', '1');
  on = /IHATMSApp/i.test(navigator.userAgent) || sessionStorage.getItem('mobileapp') === '1';
} catch { on = /IHATMSApp/i.test(navigator.userAgent); }
export const IS_MOBILE_APP = on;
export const MOBILE_ROUTES = ['/', '/bookings', '/trips', '/customers', '/invoices', '/receipts', '/reports'];
