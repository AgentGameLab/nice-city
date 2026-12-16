export async function safeFetchJson(url, options = {}, timeoutMs = 10000) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, {
      ...options,
      credentials: 'same-origin',
      headers: {
        ...(options.body ? { 'content-type': 'application/json' } : {}),
        ...(options.headers || {}),
      },
      signal: controller?.signal,
    });
    if (res.status === 304) {
      return { ok: true, status: 304, notModified: true, data: null, etag: res.headers?.get?.('etag') || '' };
    }
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return {
      ok: res.ok && data !== null && data.ok !== false,
      status: res.status,
      notModified: false,
      data,
      etag: res.headers?.get?.('etag') || '',
      errorCode: data?.error?.code || '',
      errorMessage: data?.error?.message || (res.ok && !data ? 'Invalid response' : ''),
    };
  } catch {
    return { ok: false, status: 0, notModified: false, data: null, etag: '', offline: true, errorCode: 'NETWORK_ERROR', errorMessage: '' };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function whileSubmitting(form, submit) {
  if (form.getAttribute('aria-busy') === 'true') return;
  const button = form.querySelector('[type="submit"]');
  form.setAttribute('aria-busy', 'true');
  if (button) button.disabled = true;
  try {
    await submit();
  } finally {
    if (button) button.disabled = false;
    form.removeAttribute('aria-busy');
  }
}
