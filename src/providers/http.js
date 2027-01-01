/** fetch with a timeout, and errors that can be shown to the user. */
export async function request(provider, url, { timeout = 15000, ...init } = {}) {
  try {
    return await fetch(url, { ...init, credentials: 'omit', signal: AbortSignal.timeout(timeout) });
  } catch (e) {
    throw new Error(e.name === 'TimeoutError' ? `${provider} took too long to answer.` : `${provider} could not be reached.`);
  }
}

export async function bytesOf(provider, response) {
  if (!response.ok) throw new Error(`${provider} could not send that subtitle (error ${response.status}).`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > 20 * 1024 * 1024) throw new Error('The subtitle file is too large.');
  return bytes;
}
