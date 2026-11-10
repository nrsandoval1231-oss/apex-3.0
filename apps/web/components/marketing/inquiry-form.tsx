"use client";
import { useState, type FormEvent } from "react";
import { ArrowRight, Phone } from "lucide-react";
import { contact, divisions } from "./data";
export function InquiryForm({
  initialDivision = "",
}: {
  initialDivision?: string;
}) {
  const [emailHref, setEmailHref] = useState("");
  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = `Name: ${form.get("name")}\nEmail: ${form.get("email")}\nPhone: ${form.get("phone") || "Not provided"}\nInterested in: ${form.get("division")}\n\n${form.get("project")}`;
    setEmailHref(
      `mailto:travis@apexgetsitdone.com?subject=${encodeURIComponent(`APEX project inquiry — ${form.get("division")}`)}&body=${encodeURIComponent(body)}`,
    );
  }
  return (
    <form
      className="inquiry-form"
      onSubmit={prepare}
      onChange={() => setEmailHref("")}
    >
      <label>
        Your name
        <input name="name" autoComplete="name" maxLength={100} required />
      </label>
      <label>
        Email address
        <input
          name="email"
          type="email"
          autoComplete="email"
          maxLength={150}
          required
        />
      </label>
      <label>
        Phone number <span>(optional)</span>
        <input name="phone" type="tel" autoComplete="tel" maxLength={35} />
      </label>
      <label>
        Interested in
        <select
          name="division"
          defaultValue={
            divisions.find((d) => d.slug === initialDivision)?.name ?? ""
          }
          required
        >
          <option value="" disabled>
            Select a specialty
          </option>
          {divisions.map((d) => (
            <option key={d.slug}>{d.name}</option>
          ))}
          <option>A complete property project</option>
        </select>
      </label>
      <label className="inquiry-wide">
        Tell us about your project
        <textarea name="project" rows={5} maxLength={1800} required />
      </label>
      <p className="inquiry-note inquiry-wide">
        Prepare an email to the APEX team, then send it using your email app.
        Your details stay in this page until you choose to send.
      </p>
      <button className="m-button m-button-primary inquiry-wide" type="submit">
        Prepare email inquiry
        <ArrowRight size={20} />
      </button>
      {emailHref && (
        <div className="inquiry-ready inquiry-wide" role="status">
          <h2>Your inquiry is ready.</h2>
          <p>
            It has not been sent. Open your email app, review your message, and
            send it to APEX.
          </p>
          <a href={emailHref} className="m-button m-button-primary">
            Open email app
            <ArrowRight size={18} />
          </a>
          <p>
            No email app? Call <a href={contact.phoneHref}>{contact.phone}</a>{" "}
            or email travis@apexgetsitdone.com.
          </p>
        </div>
      )}
      <a href={contact.phoneHref} className="inquiry-call inquiry-wide">
        <Phone size={18} />
        Prefer to talk? {contact.phone}
      </a>
    </form>
  );
}
