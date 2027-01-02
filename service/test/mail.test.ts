import { describe, expect, it, vi } from "vitest";
import mail, { withNewHeaders } from "../../mail/index";

const bytes = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const text = (raw: Uint8Array) => new TextDecoder("latin1").decode(raw);
const TO = "owner@example.test";
const CONTACT = "support@wordwell.test";
const SENDER = "mail@wordwell.test";
const CONTENT = "\r\n\r\n--b\r\nSubject: not a header\r\n\r\nol\xe9 \xff\x00\r\n--b--\r\n";
const RAW =
  "From: Ana <ana@example.test>\r\nSubject: Hello\r\n there\r\nDKIM-Signature: a=b;\r\n c=d\r\n" +
  `MIME-Version: 1.0\r\nContent-Type: multipart/mixed;\r\n boundary=b${CONTENT}`;

function message(headers: Record<string, string>) {
  return {
    from: "bounce@example.test",
    to: CONTACT,
    headers: new Headers(headers),
    raw: new Response(bytes(RAW)).body!,
    forward: vi.fn(() => Promise.resolve({ messageId: "1" })),
  };
}
const deliver = (m: ReturnType<typeof message>, send: () => Promise<unknown>) =>
  mail.email(m as unknown as ForwardableEmailMessage, {
    MAIL: { send } as unknown as SendEmail,
    FORWARD_TO: TO,
  });

describe("email to Wordwell", () => {
  it("gets our words before its subject, answers to the writer, and keeps its content", () => {
    const result = text(withNewHeaders(bytes(RAW), { from: SENDER, to: TO, writtenTo: CONTACT, replyTo: "Ana <ana@example.test>" }));
    const headers = result.slice(0, result.indexOf("\r\n\r\n"));
    expect(headers.match(/^Subject:/gm)).toHaveLength(1);
    expect(headers).toContain("Subject: URGENT: Wordwell - Hello\r\n there\r\n");
    expect(headers).toContain(`From: "Wordwell, to ${CONTACT}" <${SENDER}>\r\nTo: <${TO}>\r\nReply-To: Ana <ana@example.test>`);
    expect(headers).toContain("Content-Type: multipart/mixed;\r\n boundary=b");
    expect(headers).not.toMatch(/DKIM|c=d/);
    expect(result.endsWith(CONTENT)).toBe(true);
  });

  it.each([
    ["Subject: =?UTF-8?B?wqFIb2xhIQ==?=\r\n", "URGENT: Wordwell - =?UTF-8?B?wqFIb2xhIQ==?="],
    ["Subject: \r\n", "URGENT: Wordwell"],
    ["", "URGENT: Wordwell"],
  ])("with %j has the right subject", (header, subject) => {
    const raw = bytes(`From: ana@example.test\r\n${header}MIME-Version: 1.0\r\n\r\nHi`);
    const result = text(withNewHeaders(raw, { from: SENDER, to: TO, writtenTo: CONTACT, replyTo: "ana@example.test" }));
    expect(result).toContain(`\r\nSubject: ${subject}\r\n`);
  });

  it("is sent once, and not forwarded as well", async () => {
    const m = message({ from: "Ana <ana@example.test>" });
    const send = vi.fn(() => Promise.resolve({}));
    await deliver(m, send);
    expect(send).toHaveBeenCalledTimes(1);
    expect(m.forward).not.toHaveBeenCalled();
  });

  it.each(["", "<>", SENDER])("from %j is not passed on, because it is about our own message", async (from) => {
    const m = { ...message({}), from };
    const send = vi.fn(() => Promise.resolve({}));
    await deliver(m, send);
    expect(send).not.toHaveBeenCalled();
    expect(m.forward).not.toHaveBeenCalled();
  });

  it("cannot add a header through the address it was sent to", () => {
    const writtenTo = 'a"<b>\r\nBcc: c@wordwell.test';
    const result = text(withNewHeaders(bytes(RAW), { from: SENDER, to: TO, replyTo: "ana@example.test", writtenTo }));
    expect(result).not.toMatch(/^Bcc:/m);
  });

  it("still arrives, with its own subject, when it cannot be sent again", async () => {
    const m = message({ from: "Ana <ana@example.test>" });
    await deliver(m, () => Promise.reject(new Error("refused")));
    expect(m.forward).toHaveBeenCalledWith(TO);
  });
});
