"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDown, Search, X } from "lucide-react";
import {
  opportunities,
  projects,
  type Opportunity,
  type Project,
} from "../lib/demo";
import { matchesRecordFilter, uniqueSorted } from "../lib/records";
import { EmptyState, formatDate, formatMoney, StatusBadge } from "./ui";

type RowData = Opportunity | Project;

function SortMark({ direction }: { direction: false | "asc" | "desc" }) {
  if (direction === "asc") return <ArrowUp aria-hidden="true" size={14} />;
  if (direction === "desc") return <ArrowDown aria-hidden="true" size={14} />;
  return <ArrowUpDown aria-hidden="true" size={14} />;
}

function RecordTable<T extends RowData>({
  data,
  columns,
  query,
  emptyTitle,
  emptyDescription,
}: {
  data: T[];
  columns: ColumnDef<T>[];
  query: string;
  emptyTitle: string;
  emptyDescription: string;
}) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const table = useReactTable({
    data,
    columns,
    state: { sorting, globalFilter: query },
    onSortingChange: setSorting,
    sortDescFirst: false,
    globalFilterFn: (row, _columnId, filterValue: string) => {
      const values = Object.values(
        row.original as Record<string, unknown>,
      ).filter(
        (value): value is string | number =>
          typeof value === "string" || typeof value === "number",
      );
      return matchesRecordFilter(values.map(String), {
        query: filterValue,
        status: "",
      });
    },
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });
  const rows = table.getRowModel().rows;
  const sortId =
    sorting[0]?.id ?? String(table.getAllLeafColumns()[0]?.id ?? "");
  const descending = sorting[0]?.desc ?? false;

  if (!rows.length) {
    return <EmptyState title={emptyTitle} description={emptyDescription} />;
  }

  return (
    <div className="records-table-wrap">
      <div className="records-mobile-sort">
        <label htmlFor="records-mobile-sort-select">
          Sort by{" "}
          <select
            id="records-mobile-sort-select"
            aria-label="Sort by"
            value={sortId}
            onChange={(event) =>
              table.setSorting([{ id: event.target.value, desc: false }])
            }
          >
            {table.getAllLeafColumns().map((column) => (
              <option key={column.id} value={column.id}>
                {typeof column.columnDef.header === "string"
                  ? column.columnDef.header
                  : column.id}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="records-sort-direction"
          aria-label={`Sort ${descending ? "ascending" : "descending"}`}
          onClick={() => table.setSorting([{ id: sortId, desc: !descending }])}
        >
          {descending ? (
            <ArrowDown size={16} aria-hidden="true" />
          ) : (
            <ArrowUp size={16} aria-hidden="true" />
          )}
          {descending ? "Descending" : "Ascending"}
        </button>
      </div>
      <table className="records-table">
        <thead>
          {table.getHeaderGroups().map((group) => (
            <tr key={group.id}>
              {group.headers.map((header) => (
                <th
                  key={header.id}
                  scope="col"
                  aria-sort={
                    header.column.getIsSorted() === "asc"
                      ? "ascending"
                      : header.column.getIsSorted() === "desc"
                        ? "descending"
                        : undefined
                  }
                >
                  {header.isPlaceholder ? null : (
                    <button
                      type="button"
                      className="records-sort"
                      onClick={header.column.getToggleSortingHandler()}
                      aria-label={`Sort by ${String(header.column.columnDef.header)}`}
                    >
                      {flexRender(
                        header.column.columnDef.header,
                        header.getContext(),
                      )}
                      <SortMark direction={header.column.getIsSorted()} />
                    </button>
                  )}
                </th>
              ))}
            </tr>
          ))}
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              {row.getVisibleCells().map((cell) => (
                <td
                  key={cell.id}
                  data-label={String(cell.column.columnDef.header)}
                >
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function OpportunityList() {
  const [query, setQuery] = useState("");
  const [stage, setStage] = useState("");
  const [status, setStatus] = useState("");
  const [owner, setOwner] = useState("");
  const stages = useMemo(
    () => uniqueSorted(opportunities.map((item) => item.stage)),
    [],
  );
  const statuses = useMemo(
    () => uniqueSorted(opportunities.map((item) => item.status)),
    [],
  );
  const owners = useMemo(
    () => uniqueSorted(opportunities.map((item) => item.owner)),
    [],
  );
  const filtered = useMemo(
    () =>
      opportunities.filter((item) =>
        matchesRecordFilter(
          [
            item.name,
            item.customer,
            item.property,
            item.stage,
            item.status,
            item.owner,
            item.nextAction,
            item.description,
          ],
          { query, status, stage, owner },
        ),
      ),
    [query, stage, status, owner],
  );
  const columns = useMemo<ColumnDef<Opportunity>[]>(
    () => [
      {
        accessorKey: "name",
        header: "Opportunity",
        cell: ({ row }) => (
          <Link
            className="record-primary-link"
            href={`/opportunities/${row.original.id}`}
          >
            {row.original.name}
            <span>
              {row.original.customer} · {row.original.property}
            </span>
          </Link>
        ),
      },
      {
        accessorKey: "stage",
        header: "Stage",
        cell: ({ row }) => <span>{row.original.stage}</span>,
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => <StatusBadge>{row.original.status}</StatusBadge>,
      },
      {
        accessorKey: "valueCents",
        header: "Est. value",
        cell: ({ row }) => (
          <span className="numeric">
            {formatMoney(row.original.valueCents)}
          </span>
        ),
      },
      {
        accessorKey: "nextAction",
        header: "Next action",
        cell: ({ row }) => <span>{row.original.nextAction}</span>,
      },
      {
        accessorKey: "followUp",
        header: "Follow-up",
        cell: ({ row }) => (
          <span className="numeric">{formatDate(row.original.followUp)}</span>
        ),
      },
      {
        accessorKey: "owner",
        header: "Owner",
        cell: ({ row }) => <span>{row.original.owner}</span>,
      },
    ],
    [],
  );
  const active = Boolean(query || stage || status || owner);
  const reset = () => {
    setQuery("");
    setStage("");
    setStatus("");
    setOwner("");
  };

  return (
    <section className="record-workspace" aria-label="Opportunity pipeline">
      <div className="records-toolbar">
        <label className="records-search field">
          <Search aria-hidden="true" size={17} />
          <span className="sr-only">Search opportunities</span>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search names, properties, actions…"
          />
          {query && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setQuery("")}
            >
              <X size={16} />
            </button>
          )}
        </label>
        <label className="records-filter">
          <span>Stage</span>
          <select
            id="opportunity-stage-filter"
            aria-label="Stage"
            className="field"
            value={stage}
            onChange={(event) => setStage(event.target.value)}
          >
            <option value="">All stages</option>
            {stages.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        <label className="records-filter">
          <span>Status</span>
          <select
            id="opportunity-status-filter"
            aria-label="Status"
            className="field"
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            <option value="">All statuses</option>
            {statuses.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        <label className="records-filter">
          <span>Owner</span>
          <select
            id="opportunity-owner-filter"
            aria-label="Owner"
            className="field"
            value={owner}
            onChange={(event) => setOwner(event.target.value)}
          >
            <option value="">All owners</option>
            {owners.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        {active && (
          <button
            className="button-secondary records-reset"
            type="button"
            onClick={reset}
          >
            Reset filters
          </button>
        )}
      </div>
      <p className="records-count" aria-live="polite">
        Showing {filtered.length} of {opportunities.length} demonstration
        opportunities
      </p>
      <RecordTable
        data={filtered}
        columns={columns}
        query=""
        emptyTitle="No opportunities match"
        emptyDescription="Adjust or reset your filters to see more demonstration opportunities."
      />
    </section>
  );
}

export function ProjectList() {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [phase, setPhase] = useState("");
  const statuses = useMemo(
    () => uniqueSorted(projects.map((item) => item.status)),
    [],
  );
  const phases = useMemo(
    () => uniqueSorted(projects.map((item) => item.phase)),
    [],
  );
  const filtered = useMemo(
    () =>
      projects.filter((item) =>
        matchesRecordFilter(
          [
            item.name,
            item.customer,
            item.property,
            item.phase,
            item.status,
            item.owner,
            item.nextMilestone,
            item.description,
            ...item.blockers,
          ],
          { query, status, stage: phase },
        ),
      ),
    [query, status, phase],
  );
  const columns = useMemo<ColumnDef<Project>[]>(
    () => [
      {
        accessorKey: "name",
        header: "Project",
        cell: ({ row }) => (
          <Link
            className="record-primary-link"
            href={`/projects/${row.original.id}`}
          >
            {row.original.name}
            <span>
              {row.original.customer} · {row.original.property}
            </span>
          </Link>
        ),
      },
      {
        accessorKey: "phase",
        header: "Phase",
        cell: ({ row }) => <span>{row.original.phase}</span>,
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => <StatusBadge>{row.original.status}</StatusBadge>,
      },
      {
        accessorKey: "nextMilestone",
        header: "Next milestone",
        cell: ({ row }) => <span>{row.original.nextMilestone}</span>,
      },
      {
        accessorKey: "milestoneDate",
        header: "Target date",
        cell: ({ row }) => (
          <span className="numeric">
            {formatDate(row.original.milestoneDate)}
          </span>
        ),
      },
      {
        accessorKey: "blockers",
        header: "Blockers",
        cell: ({ row }) => (
          <span className="blocker-count">
            {row.original.blockers.length
              ? `${row.original.blockers.length} to resolve`
              : "None reported"}
          </span>
        ),
      },
    ],
    [],
  );
  const active = Boolean(query || status || phase);
  const reset = () => {
    setQuery("");
    setStatus("");
    setPhase("");
  };

  return (
    <section className="record-workspace" aria-label="Construction portfolio">
      <div className="records-toolbar">
        <label className="records-search field">
          <Search aria-hidden="true" size={17} />
          <span className="sr-only">Search projects</span>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search projects, customers, blockers…"
          />
          {query && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setQuery("")}
            >
              <X size={16} />
            </button>
          )}
        </label>
        <label className="records-filter">
          <span>Phase</span>
          <select
            id="project-phase-filter"
            aria-label="Phase"
            className="field"
            value={phase}
            onChange={(event) => setPhase(event.target.value)}
          >
            <option value="">All phases</option>
            {phases.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        <label className="records-filter">
          <span>Status</span>
          <select
            id="project-status-filter"
            aria-label="Status"
            className="field"
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            <option value="">All statuses</option>
            {statuses.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        {active && (
          <button
            className="button-secondary records-reset"
            type="button"
            onClick={reset}
          >
            Reset filters
          </button>
        )}
      </div>
      <p className="records-count" aria-live="polite">
        Showing {filtered.length} of {projects.length} demonstration projects
      </p>
      <RecordTable
        data={filtered}
        columns={columns}
        query=""
        emptyTitle="No projects match"
        emptyDescription="Adjust or reset your filters to see more demonstration projects."
      />
    </section>
  );
}
