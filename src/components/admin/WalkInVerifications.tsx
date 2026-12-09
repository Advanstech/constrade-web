"use client";

import { useEffect, useState } from "react";
import {
  walkInApi,
  type WalkInCaseDetail,
  type WalkInCaseRow,
} from "@/lib/api";

export function WalkInVerifications() {
  const [items, setItems] = useState<WalkInCaseRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<WalkInCaseDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    walkInApi
      .list(page, search)
      .then((data) => {
        if (alive) {
          setItems(data.items);
          setTotal(data.total);
          setError(null);
        }
      })
      .catch((e: unknown) => {
        if (alive) {
          setItems([]);
          setTotal(0);
          setError(
            e instanceof Error ? e.message : "Could not load walk-in records.",
          );
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [page, search, revision]);

  const refresh = () => {
    setLoading(true);
    setRevision((value) => value + 1);
  };
  const act = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Action failed. Please retry.");
    } finally {
      setBusy(false);
    }
  };
  const send = (row: WalkInCaseRow) => {
    if (
      !window.confirm(
        `Send the Ghana Card front/back, portrait and NIA result to trading@constantcap.com.gh? Status: ${row.status}. If already sent, this sends another copy.`,
      )
    )
      return;
    void act(async () => {
      const result = await walkInApi.dispatch(row.id);
      setNotice(result.message);
      if (selected?.id === row.id) setSelected(await walkInApi.detail(row.id));
      refresh();
    });
  };
  const date = (value: string | null) =>
    value ? new Date(value).toLocaleString("en-GB") : "Not sent";
  const rename = (row: WalkInCaseRow) => {
    const next = window.prompt(
      "Customer name (this labels the record and the certificate):",
      row.customerName ?? "",
    );
    if (next === null) return;
    const customerName = next.trim();
    if (!customerName || customerName === row.customerName) return;
    void act(async () => {
      await walkInApi.rename(row.id, customerName);
      setNotice("Customer name updated.");
      if (selected?.id === row.id) setSelected(await walkInApi.detail(row.id));
      refresh();
    });
  };
  const remove = (row: WalkInCaseRow) => {
    const label = row.customerName || row.ghanaCardNumber;
    if (
      !window.confirm(
        `Delete the walk-in record for ${label}? The case and its stored photos are removed. The NIA attempt stays in the audit trail.`,
      )
    )
      return;
    void act(async () => {
      const result = await walkInApi.remove(row.id);
      setNotice(result.message);
      if (selected?.id === row.id) setSelected(null);
      refresh();
    });
  };
  const button =
    "rounded-lg border px-3 py-2 text-xs font-semibold disabled:opacity-50 hover:opacity-80";
  const dangerButton =
    "rounded-lg border border-red-500/40 px-3 py-2 text-xs font-semibold text-red-500 disabled:opacity-50 hover:opacity-80";

  return (
    <section
      aria-label="Walk-in ID verifications"
      className="my-6 space-y-4 rounded-2xl border p-4 sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">Walk-in ID Verifications</h2>
          <p className="mt-1 text-sm opacity-70">
            Hardcopy applicants verified from the mobile Admin Hub. These
            records are separate from investor accounts.
          </p>
          <p className="mt-1 text-xs opacity-70">
            Verified packages are emailed to Trading automatically. Downloads
            and manual sends are audited.
          </p>
        </div>
        <button
          type="button"
          className={button}
          onClick={refresh}
          disabled={loading || busy}
        >
          Refresh
        </button>
      </div>
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setPage(1);
          setSearch(draft.trim());
          refresh();
        }}
      >
        <input
          aria-label="Search walk-in records"
          className="min-w-0 flex-1 rounded-lg border bg-transparent px-3 py-2 text-sm"
          placeholder="Customer, officer, Ghana Card or case reference"
          maxLength={100}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <button className={button} disabled={busy}>
          Search
        </button>
      </form>
      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="text-sm text-green-700 dark:text-green-400">
          {notice}
        </p>
      )}
      {loading ? (
        <p role="status" className="text-sm">
          Loading walk-in records…
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b text-xs opacity-70">
                <th className="p-2">Customer / reference</th>
                <th className="p-2">Ghana Card</th>
                <th className="p-2">NIA result</th>
                <th className="p-2">Recorded by</th>
                <th className="p-2">Trading email</th>
                <th className="p-2">Actions</th>
              </tr>
            </thead>
            <tbody>
              {items.map((row) => (
                <tr key={row.id} className="border-b align-top">
                  <td className="p-2">
                    <p className="font-semibold">
                      {row.customerName || "Walk-in customer"}
                    </p>
                    <p className="text-xs opacity-70">{row.id}</p>
                    <p className="text-xs opacity-70">{date(row.createdAt)}</p>
                  </td>
                  <td className="whitespace-nowrap p-2">
                    {row.ghanaCardNumber}
                  </td>
                  <td className="p-2 font-semibold">{row.status}</td>
                  <td className="p-2">
                    {[row.createdBy.firstName, row.createdBy.lastName]
                      .filter(Boolean)
                      .join(" ") || row.createdBy.email}
                  </td>
                  <td className="p-2">
                    <p>{row.dispatchState}</p>
                    <p className="text-xs opacity-70">
                      {date(row.dispatchedAt)}
                    </p>
                    {row.dispatchError && (
                      <p className="max-w-xs text-xs text-red-600 dark:text-red-400">
                        {row.dispatchError}
                      </p>
                    )}
                  </td>
                  <td className="p-2">
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        className={button}
                        disabled={busy}
                        onClick={() =>
                          void act(async () => {
                            setSelected(await walkInApi.detail(row.id));
                          })
                        }
                      >
                        View details
                      </button>
                      <button
                        type="button"
                        className={button}
                        disabled={busy || row.status === "PROCESSING"}
                        onClick={() =>
                          void act(async () => {
                            await walkInApi.download(row);
                          })
                        }
                      >
                        Download PDF
                      </button>
                      <button
                        type="button"
                        className={button}
                        disabled={busy || row.status === "PROCESSING"}
                        onClick={() => send(row)}
                      >
                        {row.dispatchedAt
                          ? "Resend to Trading"
                          : "Send to Trading"}
                      </button>
                      <button
                        type="button"
                        className={button}
                        disabled={busy}
                        onClick={() => rename(row)}
                      >
                        Rename
                      </button>
                      <button
                        type="button"
                        className={dangerButton}
                        disabled={busy || row.status === "PROCESSING"}
                        title={
                          row.status === "PROCESSING"
                            ? "Wait for the check to finish before deleting."
                            : undefined
                        }
                        onClick={() => remove(row)}
                      >
                        Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {items.length === 0 && (
            <p className="p-4 text-sm opacity-70">No walk-in records found.</p>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <p>
          {total} records · Page {page} of {Math.max(1, Math.ceil(total / 20))}
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            className={button}
            disabled={page <= 1 || loading || busy}
            onClick={() => {
              setLoading(true);
              setPage((value) => value - 1);
            }}
          >
            Previous
          </button>
          <button
            type="button"
            className={button}
            disabled={page * 20 >= total || loading || busy}
            onClick={() => {
              setLoading(true);
              setPage((value) => value + 1);
            }}
          >
            Next
          </button>
        </div>
      </div>
      {selected && (
        <div className="space-y-3 rounded-xl border p-4">
          <div className="flex items-center justify-between gap-3">
            <h3 className="font-bold">Walk-in case {selected.id}</h3>
            <button
              className={button}
              type="button"
              onClick={() => setSelected(null)}
            >
              Close details
            </button>
          </div>
          <p className="text-sm">
            NIA status: <strong>{selected.status}</strong> · Consent:{" "}
            {date(selected.consentedAt)}
          </p>
          <p className="text-xs">
            Saved evidence:{" "}
            {Object.entries(selected.documents)
              .map(
                ([name, available]) =>
                  `${name}: ${available ? "available" : "missing"}`,
              )
              .join(" · ")}
            . Images are included in the PDF download.
          </p>
          {selected.status !== "VERIFIED" && (
            <p className="text-sm text-amber-700 dark:text-amber-400">
              This is not a successful identity clearance.
            </p>
          )}
          <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-all rounded-lg border p-3 text-xs">
            {JSON.stringify(selected.result, null, 2)}
          </pre>
        </div>
      )}
    </section>
  );
}
