"use client";
import { disambiguateStaff } from "../lib/staff-labels";
import * as Dialog from "@radix-ui/react-dialog";
import { useState, type FormEvent } from "react";
import { useForm } from "react-hook-form";
import { useRouter } from "next/navigation";
import { useOperations } from "./operations-provider";
import { Button } from "./ui";
import {
  priorities,
  projectStatuses,
  taskStatuses,
  type Project,
  type Task,
  type Milestone,
} from "../lib/operations";

type EditorProps =
  | { kind: "project"; record?: Project; projectId?: string }
  | { kind: "task"; record?: Task; projectId?: string }
  | { kind: "milestone"; record?: Milestone; projectId: string };
export function OperationEditor(props: EditorProps) {
  const { data, mutate } = useOperations();
  const router = useRouter();
  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { dirtyFields },
  } = useForm<Record<string, string>>({
    shouldUnregister: true,
  });
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const selectedProject =
    watch("projectId") ||
    props.projectId ||
    (props.record && "projectId" in props.record && props.record.projectId) ||
    data?.projects[0]?.id;
  if (!data) return null;
  const { kind, record } = props;
  const title = record
    ? `Edit ${kind}`
    : kind === "project"
      ? "Create project"
      : `Add ${kind}`;
  // Members can only assign tasks to themselves (the server enforces it too).
  const memberTask = kind === "task" && data.role === "member";
  const users = disambiguateStaff(memberTask ? [data.currentUser] : data.users);
  const r = record as unknown as Record<string, string | null> | undefined;
  const field = (name: string, label: string, type = "text") => (
    <label key={name}>
      {label}
      <input
        {...register(name, {
          onChange:
            name === "projectId"
              ? () => setValue("milestoneId", "", { shouldDirty: true })
              : undefined,
        })}
        type={type}
        defaultValue={r?.[name] ?? ""}
        maxLength={
          type === "text"
            ? name === "name" || name === "title"
              ? 200
              : 500
            : undefined
        }
        required={name === "name" || name === "title"}
      />
    </label>
  );
  const select = (
    name: string,
    label: string,
    items: { id: string; name: string }[],
    empty?: string,
  ) => (
    <div className="operation-select">
      <label htmlFor={`edit-${kind}-${name}`}>{label}</label>
      <select
        id={`edit-${kind}-${name}`}
        {...register(name, {
          onChange:
            name === "projectId"
              ? () => setValue("milestoneId", "", { shouldDirty: true })
              : undefined,
        })}
        defaultValue={r?.[name] ?? (empty ? "" : items[0]?.id)}
        required={!empty}
      >
        {empty && <option value="">{empty}</option>}
        {items.map((item) => (
          <option value={item.id} key={item.id}>
            {item.name}
          </option>
        ))}
      </select>
    </div>
  );

  async function submit(fields: Record<string, string>) {
    setError("");
    setPending(true);
    const value: Record<string, unknown> = record
      ? Object.fromEntries(
          Object.entries(fields).filter(([key]) => dirtyFields[key]),
        )
      : { ...fields };
    for (const key of [
      "customerId",
      "managerId",
      "ownerId",
      "milestoneId",
      "plannedStart",
      "plannedEnd",
      "actualStart",
      "actualEnd",
      "dueDate",
      "plannedDate",
    ])
      if (key in value && value[key] === "") value[key] = null;
    if (!record && kind !== "project" && props.projectId)
      value.projectId = props.projectId;
    try {
      const saved = await mutate(
        `/api/${kind === "milestone" ? "milestones" : kind === "project" ? "projects" : "tasks"}${record ? `/${record.id}` : ""}`,
        record ? "PATCH" : "POST",
        value,
      );
      setOpen(false);
      if (kind === "project" && !record && saved.id)
        router.push(`/projects/${saved.id}`);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Unable to save.");
    } finally {
      setPending(false);
    }
  }
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(value) => {
        if (!pending) {
          reset(
            value
              ? Object.fromEntries(
                  Object.entries(record ?? {}).map(([key, value]) => [
                    key,
                    value ?? "",
                  ]),
                )
              : undefined,
          );
          setOpen(value);
          setError("");
        }
      }}
    >
      <Dialog.Trigger asChild>
        <Button
          variant={kind === "project" && !record ? "primary" : "secondary"}
        >
          {title}
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="operation-dialog">
          <Dialog.Title>{title}</Dialog.Title>
          <Dialog.Description>
            Save changes to your workspace. Fields can be completed as the
            project develops.
          </Dialog.Description>
          <form onSubmit={handleSubmit(submit)} className="operation-form">
            {kind === "project" ? (
              <>
                <div className="form-grid">
                  {field("name", "Project name")}
                  {select(
                    "customerId",
                    "Customer",
                    data.customers,
                    "Select customer",
                  )}
                  {field("address", "Address")}
                  {field("location", "Location")}
                  {field("projectType", "Project type")}
                  {field("division", "Division")}
                  {select(
                    "status",
                    "Project status",
                    projectStatuses.map((s) => ({
                      id: s,
                      name: s.replaceAll("_", " "),
                    })),
                  )}
                  {select("managerId", "Project manager", users, "Unassigned")}
                  {field("plannedStart", "Planned start", "date")}
                  {field("plannedEnd", "Planned end", "date")}
                  {field("actualStart", "Actual start", "date")}
                  {field("actualEnd", "Actual end", "date")}
                </div>
                <label>
                  Description
                  <textarea
                    {...register("description")}
                    defaultValue={r?.description ?? ""}
                    maxLength={4000}
                  />
                </label>
              </>
            ) : (
              <>
                {!props.projectId &&
                  select("projectId", "Project", data.projects)}
                {field(
                  kind === "task" ? "title" : "name",
                  kind === "task" ? "Task title" : "Milestone name",
                )}
                {select(
                  "ownerId",
                  "Owner",
                  users,
                  memberTask ? undefined : "Unassigned",
                )}
                {kind === "task" ? (
                  <>
                    {select(
                      "priority",
                      "Priority",
                      priorities.map((s) => ({ id: s, name: s })),
                    )}
                    {select(
                      "status",
                      "Task status",
                      taskStatuses.map((s) => ({
                        id: s,
                        name: s.replaceAll("_", " "),
                      })),
                    )}
                    {field("dueDate", "Due date", "date")}
                    {select(
                      "milestoneId",
                      "Milestone",
                      data.milestones.filter(
                        (m) => m.projectId === selectedProject,
                      ),
                      "No milestone",
                    )}
                    <label>
                      Description
                      <textarea
                        {...register("description")}
                        defaultValue={r?.description ?? ""}
                        maxLength={4000}
                      />
                    </label>
                  </>
                ) : (
                  <>
                    {field("plannedDate", "Planned date", "date")}
                    {select("status", "Milestone status", [
                      { id: "planned", name: "planned" },
                      { id: "complete", name: "complete" },
                    ])}
                  </>
                )}
              </>
            )}
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <div className="form-actions">
              <Dialog.Close asChild>
                <Button type="button" disabled={pending}>
                  Cancel
                </Button>
              </Dialog.Close>
              <Button type="submit" variant="primary" disabled={pending}>
                {pending ? "Saving…" : `Save ${kind}`}
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
export function CustomerEditor() {
  const { mutate } = useOperations();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const name = new FormData(e.currentTarget).get("name");
    setPending(true);
    setError("");
    try {
      await mutate("/api/customers", "POST", { name });
      setOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to create customer.");
    } finally {
      setPending(false);
    }
  }
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(value) => {
        if (!pending) {
          setOpen(value);
          setError("");
        }
      }}
    >
      <Dialog.Trigger asChild>
        <Button>Add customer</Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="operation-dialog">
          <Dialog.Title>Add customer</Dialog.Title>
          <Dialog.Description>
            Create a customer identity for project assignment.
          </Dialog.Description>
          <form className="operation-form" onSubmit={submit}>
            <label>
              Customer name
              <input name="name" required maxLength={200} />
            </label>
            {error && <p role="alert">{error}</p>}
            <div className="form-actions">
              <Dialog.Close asChild>
                <Button type="button" disabled={pending}>
                  Cancel
                </Button>
              </Dialog.Close>
              <Button variant="primary" disabled={pending}>
                {pending ? "Saving…" : "Save customer"}
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
