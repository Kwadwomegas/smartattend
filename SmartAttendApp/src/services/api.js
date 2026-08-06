import * as SecureStore from 'expo-secure-store';
import { DEFAULT_SERVER_URL, API_ENTRY, FACE_SERVICE_PATH, FACE_SERVICE_KEY } from '../constants/config';

const SERVER_URL_KEY = 'server_url';

class ApiService {
  constructor() {
    // Server root WITHOUT trailing slash, e.g. http://192.168.1.20/Attendance
    this.serverUrl = DEFAULT_SERVER_URL;
    this.accessToken = null;
    this.refreshToken = null;
    this.onUnauthorized = null; // callback for auth context
  }

  /** Normalise + set the server root (strips trailing slash and any /api suffix). */
  setServerUrl(url) {
    let u = (url || '').trim().replace(/\/+$/, '');
    u = u.replace(/\/api(\/index\.php)?$/i, ''); // tolerate users pasting the /api path
    this.serverUrl = u;
  }

  async loadServerUrl() {
    try {
      const saved = await SecureStore.getItemAsync(SERVER_URL_KEY);
      if (saved) this.setServerUrl(saved);
    } catch (e) {
      console.warn('Failed to load server URL:', e);
    }
  }

  async saveServerUrl(url) {
    this.setServerUrl(url);
    try {
      await SecureStore.setItemAsync(SERVER_URL_KEY, this.serverUrl);
    } catch (e) {
      console.warn('Failed to save server URL:', e);
    }
  }

  /**
   * Build the full request URL. The PHP API is a single front controller:
   *   <serverUrl>/api/index.php?_path=/route&<extra query>
   * endpoint may already carry a query string (e.g. '/employees?page=1').
   */
  buildUrl(endpoint) {
    const q = endpoint.indexOf('?');
    const path = q === -1 ? endpoint : endpoint.slice(0, q);
    const extra = q === -1 ? '' : '&' + endpoint.slice(q + 1);
    return `${this.serverUrl}${API_ENTRY}?_path=${encodeURIComponent(path)}${extra}`;
  }

  setTokens(access, refresh) {
    this.accessToken = access;
    this.refreshToken = refresh;
  }

  async loadTokens() {
    try {
      this.accessToken = await SecureStore.getItemAsync('access_token');
      this.refreshToken = await SecureStore.getItemAsync('refresh_token');
    } catch (e) {
      console.warn('Failed to load tokens:', e);
    }
  }

  async saveTokens(access, refresh) {
    this.accessToken = access;
    this.refreshToken = refresh;
    try {
      await SecureStore.setItemAsync('access_token', access);
      if (refresh) await SecureStore.setItemAsync('refresh_token', refresh);
    } catch (e) {
      console.warn('Failed to save tokens:', e);
    }
  }

  async clearTokens() {
    this.accessToken = null;
    this.refreshToken = null;
    try {
      await SecureStore.deleteItemAsync('access_token');
      await SecureStore.deleteItemAsync('refresh_token');
    } catch (e) {
      console.warn('Failed to clear tokens:', e);
    }
  }

  async request(method, endpoint, body = null, options = {}) {
    const url = this.buildUrl(endpoint);
    const headers = {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    };

    if (this.accessToken && !options.noAuth) {
      headers['Authorization'] = `Bearer ${this.accessToken}`;
      // Fallback header — some Apache/CGI setups strip Authorization.
      headers['X-Authorization'] = `Bearer ${this.accessToken}`;
    }

    const config = { method, headers };
    if (body && method !== 'GET') {
      config.body = JSON.stringify(body);
    }

    try {
      const response = await fetch(url, config);
      // The API always returns JSON; if we get HTML (e.g. a 404 page or a
      // misconfigured server URL), surface a clear error instead of a parse crash.
      const text = await response.text();
      let data;
      try {
        data = JSON.parse(text);
      } catch (_) {
        throw new ApiError(
          'Unexpected response from server. Check the Server URL points to your SmartAttend installation.',
          response.status || 502
        );
      }

      // Handle token expiry
      if (response.status === 401 && !options.noAuth && !options.isRetry) {
        const refreshed = await this.tryRefreshToken();
        if (refreshed) {
          return this.request(method, endpoint, body, { ...options, isRetry: true });
        } else {
          if (this.onUnauthorized) this.onUnauthorized();
          throw new ApiError('Session expired. Please log in again.', 401);
        }
      }

      if (!response.ok) {
        throw new ApiError(
          data.error || data.message || 'Request failed',
          response.status,
          data.errors,
          data.code || null
        );
      }

      return data;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if (error.message?.includes('Network request failed')) {
        throw new ApiError('Cannot connect to server. Check your network connection.', 0);
      }
      throw new ApiError(error.message || 'An unexpected error occurred', 500);
    }
  }

  async tryRefreshToken() {
    if (!this.refreshToken) return false;
    try {
      const res = await this.request('POST', '/auth/refresh', {
        refresh_token: this.refreshToken,
      }, { noAuth: true });

      if (res.data?.access_token) {
        await this.saveTokens(res.data.access_token, res.data.refresh_token || this.refreshToken);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  // Connectivity check against a candidate server URL (does not change state).
  // Returns true if the URL serves the SmartAttend API.
  async checkServer(candidateUrl) {
    const base = (candidateUrl || '').trim().replace(/\/+$/, '').replace(/\/api(\/index\.php)?$/i, '');
    const url = `${base}${API_ENTRY}?_path=${encodeURIComponent('/health')}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      const text = await res.text();
      const data = JSON.parse(text);
      return res.ok && data && data.success === true;
    } catch (_) {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  // Auth
  login(email, password) {
    return this.request('POST', '/auth/login', { email, password }, { noAuth: true });
  }

  logout() {
    return this.request('POST', '/auth/logout', { refresh_token: this.refreshToken });
  }

  getMe() {
    return this.request('GET', '/auth/me');
  }

  changePassword(currentPassword, newPassword) {
    return this.request('POST', '/auth/change-password', {
      current_password: currentPassword,
      new_password: newPassword,
    });
  }

  forgotPassword(email) {
    return this.request('POST', '/auth/forgot-password', { email }, { noAuth: true });
  }

  resetPassword(token, email, newPassword) {
    return this.request('POST', '/auth/reset-password', {
      token, email, new_password: newPassword,
    }, { noAuth: true });
  }

  // Dashboard
  getDashboardStats() {
    return this.request('GET', '/dashboard/stats');
  }

  // Attendance
  checkIn(data) {
    return this.request('POST', '/attendance/check-in', data);
  }

  checkOut(data) {
    return this.request('POST', '/attendance/check-out', data);
  }

  getTodaySummary() {
    return this.request('GET', '/attendance/today-summary');
  }

  getAttendanceHistory(params = '') {
    return this.request('GET', `/attendance${params ? '?' + params : ''}`);
  }

  getEmployeeAttendance(empId, params = '') {
    return this.request('GET', `/attendance/employee/${empId}${params ? '?' + params : ''}`);
  }

  // Employees
  getEmployees(params = '') {
    return this.request('GET', `/employees${params ? '?' + params : ''}`);
  }

  getEmployee(id) {
    return this.request('GET', `/employees/${id}`);
  }

  // Leave (route is /leaves, review is PATCH, balance needs employee id)
  getLeaveRequests(params = '') {
    return this.request('GET', `/leaves${params ? '?' + params : ''}`);
  }
  createLeaveRequest(data) {
    return this.request('POST', '/leaves', data);
  }
  reviewLeave(id, data) {
    return this.request('PATCH', `/leaves/${id}/review`, data);
  }
  cancelLeave(id) {
    return this.request('PATCH', `/leaves/${id}/cancel`, {});
  }
  getLeaveBalance(empId) {
    return this.request('GET', `/leaves/balance/${empId}`);
  }

  // Attendance / Leave Corrections
  getCorrections(params = '') {
    return this.request('GET', `/corrections${params ? '?' + params : ''}`);
  }
  createCorrection(data) {
    return this.request('POST', '/corrections', data);
  }
  reviewCorrection(id, data) {
    return this.request('PATCH', `/corrections/${id}/review`, data);
  }

  // Field Attendance (field work)
  getFieldAttendance(params = '') {
    return this.request('GET', `/field-attendance${params ? '?' + params : ''}`);
  }
  getFieldAttendanceStats() {
    return this.request('GET', '/field-attendance/stats');
  }
  createFieldAttendance(data) {
    return this.request('POST', '/field-attendance', data);
  }
  reviewFieldAttendance(id, data) {
    return this.request('PATCH', `/field-attendance/${id}/review`, data);
  }
  respondFieldAttendance(id, notes) {
    return this.request('PATCH', `/field-attendance/${id}/respond`, { notes });
  }
  cancelFieldAttendance(id) {
    return this.request('PATCH', `/field-attendance/${id}/cancel`, {});
  }

  // Early clock-out
  requestEarlyCheckout(reason) {
    return this.request('POST', '/early-checkout', { reason });
  }
  getEarlyCheckouts(params = '') {
    return this.request('GET', `/early-checkout${params ? '?' + params : ''}`);
  }
  reviewEarlyCheckout(id, data) {
    return this.request('PATCH', `/early-checkout/${id}/review`, data);
  }
  cancelEarlyCheckout(id) {
    return this.request('PATCH', `/early-checkout/${id}/cancel`, {});
  }

  // Face descriptor (enrollment / verification template)
  getFaceDescriptor(empId) {
    return this.request('GET', `/employees/${empId}/face-descriptor`);
  }
  registerFace(empId, data) {
    return this.request('POST', `/employees/${empId}/face`, data);
  }

  // Face-descriptor COMPUTATION — a separate stateless CV service, not the
  // main PHP API. Turns a burst of captured photos into a 128-D descriptor
  // using the exact same face-api.js models the web app uses, so results are
  // directly comparable to descriptors already stored via the browser.
  async computeFaceDescriptor(base64Images) {
    const url = `${this.serverUrl}${FACE_SERVICE_PATH}/descriptor`;
    let response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Face-Service-Key': FACE_SERVICE_KEY },
        body: JSON.stringify({ images: base64Images }),
      });
    } catch (e) {
      throw new ApiError('Cannot reach the face verification service. Check your network connection.', 0);
    }
    const text = await response.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch (_) {
      throw new ApiError('Unexpected response from the face verification service.', response.status || 502);
    }
    if (!response.ok || !data.success) {
      throw new ApiError(data.message || 'Could not process the face scan', response.status, null, data.code || null);
    }
    return data;
  }

  // Single-frame live-scan check — polled repeatedly (no capture button) while
  // the face-scan screen is open. A "no face" / "not matched" result is a
  // NORMAL outcome here, not an error — only a genuine request failure throws.
  // Returns { face_found, matched, similarity, descriptor, nose, photo }.
  async verifyFace(base64Image, storedDescriptor) {
    const url = `${this.serverUrl}${FACE_SERVICE_PATH}/verify`;
    let response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Face-Service-Key': FACE_SERVICE_KEY },
        body: JSON.stringify({ image: base64Image, stored_descriptor: storedDescriptor }),
      });
    } catch (e) {
      throw new ApiError('Cannot reach the face verification service. Check your network connection.', 0);
    }
    const text = await response.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch (_) {
      throw new ApiError('Unexpected response from the face verification service.', response.status || 502);
    }
    if (!response.ok || !data.success) {
      throw new ApiError(data.message || 'Could not process the face scan', response.status, null, data.code || null);
    }
    return data;
  }

  // Notifications
  getNotifications(params = '') {
    return this.request('GET', `/notifications${params ? '?' + params : ''}`);
  }

  markNotificationRead(id) {
    return this.request('PATCH', `/notifications/${id}/read`);
  }

  markAllNotificationsRead() {
    return this.request('PATCH', '/notifications/read-all');
  }

  // Reports
  getDailyReport(params = '') {
    return this.request('GET', `/reports/daily${params ? '?' + params : ''}`);
  }

  getMonthlyReport(params = '') {
    return this.request('GET', `/reports/monthly${params ? '?' + params : ''}`);
  }

  // GET helpers
  get(endpoint) {
    return this.request('GET', endpoint);
  }

  post(endpoint, body) {
    return this.request('POST', endpoint, body);
  }

  put(endpoint, body) {
    return this.request('PUT', endpoint, body);
  }

  patch(endpoint, body) {
    return this.request('PATCH', endpoint, body);
  }

  del(endpoint) {
    return this.request('DELETE', endpoint);
  }
}

export class ApiError extends Error {
  constructor(message, status, errors = null, code = null) {
    super(message);
    this.status = status;
    this.errors = errors;
    this.code = code;
    this.name = 'ApiError';
  }
}

// Singleton
const api = new ApiService();
export default api;
