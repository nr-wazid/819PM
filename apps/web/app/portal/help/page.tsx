"use client";

import { BookOpen, CalendarCheck, CircleQuestionMark, FileText, Mail, Phone } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/card";
import { PageHeader } from "@/ui/page-header";

interface PublicContact {
  readonly email?: string;
  readonly phone?: string;
  readonly website?: string;
}

interface PublicBusinessResponse {
  readonly business?: { readonly name: string; readonly contact: PublicContact } | null;
}

const HELP_LINKS = [
  {
    icon: CalendarCheck,
    title: "Appointments",
    description:
      "Book a new appointment or return to your overview to see your next visit and move or cancel an appointment when allowed by the policy.",
    href: "/book",
    label: "Book an appointment",
  },
  {
    icon: FileText,
    title: "Documents",
    description:
      "Upload requested documents, check inspection results, download accepted versions or sign an exact document version.",
    href: "/portal/documents",
    label: "Open documents",
  },
  {
    icon: CircleQuestionMark,
    title: "Quotes, orders and invoices",
    description:
      "Review sent quote revisions, follow customer-visible order progress, and view invoices, receipts and membership visits.",
    href: "/portal",
    label: "Open customer portal",
  },
  {
    icon: BookOpen,
    title: "Account access",
    description:
      "Manage your sign-in devices, passwordless sign-in or two-factor authentication from your account page.",
    href: "/account",
    label: "Account and devices",
  },
] as const;

export default function PortalHelpPage() {
  const [contact, setContact] = useState<{
    name: string;
    contact: PublicContact;
  } | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const response = await fetch("/api/v1/public/business", {
          credentials: "same-origin",
        });
        if (!response.ok) return;
        const data = (await response.json()) as PublicBusinessResponse;
        if (!cancelled && data.business) {
          setContact({ name: data.business.name, contact: data.business.contact ?? {} });
        }
      } catch {
        // The help page remains useful without business contact details.
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const hasContactChannel = Boolean(contact?.contact.email || contact?.contact.phone);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        title="Help and support"
        description="Private guidance for your appointments, documents, quotes, orders, invoices, memberships and account access."
        actions={
          <>
            <Link
              href="/portal"
              className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4"
            >
              Back to portal
            </Link>
            <Link
              href="/"
              className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4"
            >
              Home
            </Link>
          </>
        }
      />

      <section aria-labelledby="help-topics-heading" className="space-y-3">
        <h2 id="help-topics-heading" className="m-0 text-lg">
          Common tasks
        </h2>
        <div className="grid gap-4 sm:grid-cols-2">
          {HELP_LINKS.map((item) => {
            const Icon = item.icon;
            return (
              <Card key={item.title}>
                <CardHeader>
                  <span className="flex size-9 items-center justify-center rounded-lg bg-muted text-foreground">
                    <Icon aria-hidden="true" className="size-4" />
                  </span>
                  <CardTitle>{item.title}</CardTitle>
                  <CardDescription>{item.description}</CardDescription>
                </CardHeader>
                <CardContent>
                  <Link
                    href={item.href}
                    className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4"
                  >
                    {item.label}
                  </Link>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </section>

      <Card>
        <CardHeader>
          <CardTitle>Contact the business</CardTitle>
          <CardDescription>
            {contact
              ? `Questions about a visit or document can be sent directly to ${contact.name}.`
              : "If you need to change something or share a document, use the links above. If the business sent you an action link, open it from your appointment or documents page to verify your contact."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {loading ? (
            <p role="status" className="my-0 text-sm text-muted-foreground">
              Loading business contact details…
            </p>
          ) : null}
          {!loading && hasContactChannel && contact ? (
            <ul className="m-0 grid list-none gap-2 p-0 text-sm">
              {contact.contact.email ? (
                <li>
                  <a
                    href={`mailto:${contact.contact.email}`}
                    className="inline-flex min-h-11 items-center gap-2 underline underline-offset-4"
                  >
                    <Mail aria-hidden="true" className="size-4" />
                    {contact.contact.email}
                  </a>
                </li>
              ) : null}
              {contact.contact.phone ? (
                <li>
                  <a
                    href={`tel:${contact.contact.phone}`}
                    className="inline-flex min-h-11 items-center gap-2 underline underline-offset-4"
                  >
                    <Phone aria-hidden="true" className="size-4" />
                    {contact.contact.phone}
                  </a>
                </li>
              ) : null}
            </ul>
          ) : null}
          {!loading && contact && !hasContactChannel ? (
            <Alert variant="info">
              <AlertTitle>No contact channel published</AlertTitle>
              <AlertDescription>
                This business has not published an email or phone channel yet. Use the portal
                sections above or the contact details on your booking confirmation.
              </AlertDescription>
            </Alert>
          ) : null}
          {!loading && !contact ? (
            <p className="my-0 text-sm text-muted-foreground">
              Business contact details are not published yet. Use the portal sections above to
              continue, or reply to a message you received from the business.
            </p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Privacy and verification</CardTitle>
          <CardDescription>
            This portal only shows records linked to your verified contact. Action links are
            single-purpose, expire, and cannot be reused. Profile corrections stay pending until you
            verify the single-use email link.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <p className="my-0 text-sm text-muted-foreground">
            If you are signed out and need to return,{" "}
            <Link href="/sign-in" className="underline underline-offset-4">
              sign in safely
            </Link>{" "}
            or request a fresh passwordless link.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
