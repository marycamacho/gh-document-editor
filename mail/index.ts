/**
 * Passes on email sent to any address at Wordwell's domain, with the same words at the
 * start of each subject. Cloudflare's own forwarding cannot change a subject, so
 * this sends the message again from our address. A reply goes to the person who wrote.
 */
import { EmailMessage } from "cloudflare:email";

const SUBJECT = "URGENT: Wordwell";
/** The part before "@" of the address that the message is sent again from. */
const SENDER = "mail";

interface MailEnv {
  MAIL: SendEmail;
  /** A secret, because this repository is public. Has to be a verified destination in Cloudflare. */
  FORWARD_TO: string;
}

const LINE_END = "\r\n";
const isAscii = (text: string) => /^[\x20-\x7e]+$/.test(text);
/** One character for each byte, so that attachments and other alphabets stay as they are. */
const toText = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes);

/** Where the headers end and the content begins. */
function contentStart(raw: Uint8Array): number {
  for (let i = 0; i + 3 < raw.length; i++) {
    if (raw[i] === 13 && raw[i + 1] === 10 && raw[i + 2] === 13 && raw[i + 3] === 10) return i;
  }
  return raw.length;
}

/** The same content under new headers. Only the subject and those that describe the content are kept. */
export function withNewHeaders(
  raw: Uint8Array,
  { from, to, replyTo, writtenTo }: { from: string; to: string; replyTo: string; writtenTo: string },
): Uint8Array {
  const end = contentStart(raw);
  // A header can go on over several lines. Those after the first start with a space.
  const old = toText(raw.subarray(0, end)).split(/\r\n(?![ \t])/);
  const kept = old.filter((header) => /^(content-[a-z-]+|mime-version):/i.test(header));
  // As it was written, because one in another alphabet is encoded.
  const subject = old.find((header) => /^subject:/i.test(header))?.slice("subject:".length).trim();
  const headers = [
    // Whoever writes can choose this address, so only plain characters are kept.
    `From: "Wordwell, to ${writtenTo.replace(/[^\w.+@-]/g, "")}" <${from}>`,
    `To: <${to}>`,
    `Reply-To: ${replyTo}`,
    `Subject: ${SUBJECT}${subject ? ` - ${subject}` : ""}`,
    `Date: ${new Date().toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: <${crypto.randomUUID()}@${from.split("@")[1]}>`,
    ...kept,
  ].join(LINE_END);
  const start = Uint8Array.from(headers, (c) => c.charCodeAt(0));
  const all = new Uint8Array(start.length + raw.length - end);
  all.set(start);
  all.set(raw.subarray(end), start.length);
  return all;
}

export default {
  async email(message, env) {
    const from = `${SENDER}@${message.to.split("@").at(-1)}`;
    // A notice that an email could not be delivered has no sender. Passing on one
    // about our own message could go round forever.
    if (!message.from.includes("@") || message.from === from) return;
    const named = message.headers.get("reply-to") ?? message.headers.get("from") ?? "";
    const replyTo = isAscii(named) ? named : `<${message.from}>`;
    const raw = new Uint8Array(await new Response(message.raw).arrayBuffer());
    const again = withNewHeaders(raw, {
      from,
      to: env.FORWARD_TO,
      replyTo,
      writtenTo: message.to,
    });
    try {
      await env.MAIL.send(new EmailMessage(from, env.FORWARD_TO, new Response(again).body!));
    } catch {
      // Arriving with its own subject is better than not arriving.
      await message.forward(env.FORWARD_TO);
    }
  },
} satisfies ExportedHandler<MailEnv>;
