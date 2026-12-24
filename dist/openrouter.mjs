export const appName='RePlump';
export const appUrl='https://replump.mati-h.chatgpt.site';
export const attributionHeaders=Object.freeze({
  'HTTP-Referer':appUrl,
  'X-OpenRouter-Title':appName,
});

export function authorizationUrl(callbackUrl,challenge) {
  const url=new URL('https://openrouter.ai/auth');
  url.search=new URLSearchParams({
    callback_url:callbackUrl,
    code_challenge:challenge,
    code_challenge_method:'S256',
    key_label:appName,
  });
  return url;
}
