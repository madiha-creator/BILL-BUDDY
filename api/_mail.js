// Sends email through your own Gmail account (free, no card, no domain needed).
// Needs two environment variables in Vercel:
//   GMAIL_USER          your Gmail address, e.g. billbuddy.app@gmail.com
//   GMAIL_APP_PASSWORD  a 16-character Google "App password" (NOT your normal password)

import nodemailer from "nodemailer";
import { HttpError } from "./_lib.js";

export const mailConfigured = () => Boolean(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD);

export function needMail() {
  if (!mailConfigured()) throw new HttpError(500, "Email is not set up on the server yet (missing GMAIL_USER / GMAIL_APP_PASSWORD).");
}

export async function sendMail({ to, subject, text, html }) {
  needMail();
  const transport = nodemailer.createTransport({
    service: "gmail",
    auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD.replace(/\s+/g, "") },
  });
  await transport.sendMail({ from: `Bill Buddy <${process.env.GMAIL_USER}>`, to, subject, text, html });
}
