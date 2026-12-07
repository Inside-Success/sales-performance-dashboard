import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { auth } from "@/auth";
import { getAskSalesFaqAccess } from "@/lib/ask-sales-faq/access";
import { callFaqWorker } from "@/lib/ask-sales-faq/revamp/private-worker";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "FAQ source | Magic Mike",
  robots: { index: false, follow: false },
};

interface Passage {
  title: string;
  text: string;
  reviewedAt: string;
  original: string;
  role: string;
  evidenceLinks?: { label: string; url: string }[];
}

export default async function RepSource({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!getAskSalesFaqAccess(session).ok) notFound();

  const { id } = await params;
  if (!/^[a-f0-9]{24}$/.test(id)) notFound();
  const { passage } = await callFaqWorker({op:"source", id}) as {passage: Passage | null};
  if (!passage) notFound();
  return (
    <main className="mx-auto max-w-3xl space-y-5 px-6 py-12">
      <h1 className="text-2xl font-semibold">{passage.title}</h1>
      <p className="text-sm">{passage.role} · Reviewed {passage.reviewedAt.slice(0, 10)}</p>
      <p className="whitespace-pre-wrap">{passage.text}</p>
      {passage.evidenceLinks?.length ? (
        <ul className="space-y-2">
          {passage.evidenceLinks.map((link, i) => (
            <li key={link.url}><a className="underline" href={link.url}>{link.label}{passage.evidenceLinks!.length > 1 ? ` ${i + 1}` : ""}</a></li>
          ))}
        </ul>
      ) : null}
      <a className="underline" href={passage.original}>Open the registered policy record</a>
    </main>
  );
}
