/** Makes typed text safe to place inside HTML we build ourselves. */
export const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** The words of an HTML fragment (a Google Calendar description, which anyone who sends an invite can write). Parsed without running or loading anything. */
export const htmlToText = (html: string) => new DOMParser().parseFromString(html.replace(/<(br|\/p|\/li|\/div)[^>]*>/gi, '\n$&'), 'text/html').body.textContent?.trim() ?? '';
