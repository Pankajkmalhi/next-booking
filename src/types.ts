/**
 * The shape this library hands to your mail sender.
 *
 * Deliberately not an integration. Sending mail is the one part of a booking
 * flow every codebase already has an opinion about -- Resend, Postmark, SES,
 * nodemailer against a company relay -- and a library that picks one for you is
 * a library you have to fight. These functions return a message; what carries it
 * is yours.
 */
export interface LeadMail {
  subject: string;
  text: string;
  html: string;
  /** The visitor's address, so replying in the inbox reaches them directly. */
  replyTo: string;
  /** Recipient. Unset means your own inbox; confirmations set it to the visitor. */
  to?: string;
  attachments?: { filename: string; content: string; contentType: string }[];
}
