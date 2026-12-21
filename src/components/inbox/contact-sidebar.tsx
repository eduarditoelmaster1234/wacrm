"use client";

import { useState, useEffect, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { canSendMessages } from "@/lib/auth/roles";
import type { Contact, Deal, ContactNote, Tag } from "@/types";
import {
  Phone,
  Mail,
  Copy,
  Check,
  User,
  Tag as TagIcon,
  DollarSign,
  StickyNote,
  Plus,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ScrollArea } from "@/components/ui/scroll-area";
import { format } from "date-fns";
import { useLocale, useTranslations } from "next-intl";
import { getDateLocale } from "@/i18n/date-locale";
import { contactHandle } from "@/lib/whatsapp/wa-identity";
import { addContactTag, deleteContactTag } from "@/lib/contacts/tag-api";
import { avatarTone } from "@/components/ui/avatar-tone";

interface ContactSidebarProps {
  contact: Contact | null;
}

export function ContactSidebar({ contact }: ContactSidebarProps) {
  const tSidebar = useTranslations("Inbox.sidebar");
  const dateLocale = getDateLocale(useLocale());
  const tThread = useTranslations("Inbox.messageThread");

  const { accountId, accountRole } = useAuth();
  const canManageContactTags = accountRole ? canSendMessages(accountRole) : false;
  const [copied, setCopied] = useState(false);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [notes, setNotes] = useState<ContactNote[]>([]);
  const [tags, setTags] = useState<(Tag & { contact_tag_id: string })[]>([]);
  const [allTags, setAllTags] = useState<Tag[]>([]);
  const [savingTags, setSavingTags] = useState(false);
  const [newNote, setNewNote] = useState("");
  const [addingNote, setAddingNote] = useState(false);

  const fetchContactData = useCallback(async () => {
    if (!contact) return;

    const supabase = createClient();

    // Fetch deals, notes, and tags in parallel
    const [dealsRes, notesRes, tagsRes, allTagsRes] = await Promise.all([
      supabase
        .from("deals")
        .select("*, stage:pipeline_stages(*)")
        .eq("contact_id", contact.id)
        .order("created_at", { ascending: false }),
      supabase
        .from("contact_notes")
        .select("*")
        .eq("contact_id", contact.id)
        .order("created_at", { ascending: false }),
      supabase
        .from("contact_tags")
        .select("id, tag_id, tags(*)")
        .eq("contact_id", contact.id),
      supabase.from("tags").select("*").order("name"),
    ]);

    if (dealsRes.data) setDeals(dealsRes.data);
    if (notesRes.data) setNotes(notesRes.data);
    if (allTagsRes.data) setAllTags(allTagsRes.data as Tag[]);
    if (tagsRes.data) {
      const mapped = tagsRes.data
        .filter((ct: Record<string, unknown>) => ct.tags)
        .map((ct: Record<string, unknown>) => ({
          ...(ct.tags as Tag),
          contact_tag_id: ct.id as string,
        }));
      setTags(mapped);
    }
  }, [contact]);

  // Load on contact change. setContactData/setTags run inside async
  // Supabase callbacks, not synchronously in the effect body.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchContactData();
  }, [fetchContactData]);

  const handleToggleTag = useCallback(async (tagId: string) => {
    if (!contact || savingTags) return;
    const assignedTag = tags.find((tag) => tag.id === tagId);
    setSavingTags(true);
    try {
      if (assignedTag) await deleteContactTag(contact.id, tagId);
      else await addContactTag(contact.id, tagId);
      await fetchContactData();
    } catch (error) {
      console.error("Failed to update contact tags from inbox:", error);
      toast.error(
        error instanceof Error ? error.message : tSidebar("tagUpdateFailed"),
      );
    } finally {
      setSavingTags(false);
    }
  }, [contact, fetchContactData, savingTags, tags, tSidebar]);

  const handleCopyPhone = useCallback(async () => {
    // Copies whatever the row displays — a BSUID-only contact has no
    // phone number to copy, but its @username still identifies them.
    const handle = contact ? contactHandle(contact) : '';
    if (!handle) return;
    await navigator.clipboard.writeText(handle);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    // Dep is the whole `contact` object (not `contact?.phone`) so the
    // React Compiler's inference agrees with the manual dep list —
    // fixes the `preserve-manual-memoization` lint error.
  }, [contact]);

  const handleAddNote = useCallback(async () => {
    if (!contact || !newNote.trim()) return;
    if (!accountId) return;
    setAddingNote(true);

    const supabase = createClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user;

    const { data, error } = await supabase
      .from("contact_notes")
      .insert({
        contact_id: contact.id,
        account_id: accountId,
        user_id: user?.id,
        note_text: newNote.trim(),
      })
      .select()
      .single();

    if (!error && data) {
      setNotes((prev) => [data, ...prev]);
      setNewNote("");
    }
    setAddingNote(false);
  }, [contact, newNote, accountId]);

  if (!contact) {
    return (
      <div className="flex h-full w-72 flex-col items-center justify-center gap-3 border-l border-border/70 bg-card px-6 text-center">
        <span className="flex size-12 items-center justify-center rounded-2xl bg-card-2 text-muted-foreground">
          <User className="size-5" />
        </span>
        <p className="text-sm text-muted-foreground">{tThread("selectConversation")}</p>
      </div>
    );
  }

  const displayName = contact.name || contactHandle(contact);
  const initials = displayName.charAt(0).toUpperCase();

  const tone = avatarTone(contact.id ?? displayName);

  return (
    <div className="flex h-full w-72 flex-col border-l border-border/70 bg-card">
      <ScrollArea className="flex-1">
        <div className="p-4">
          {/* Contact Info */}
          <div className="flex flex-col items-center rounded-2xl border border-border/60 bg-card-2/35 px-4 py-5 text-center">
            <div
              className="flex size-16 items-center justify-center overflow-hidden rounded-full text-lg font-bold shadow-[0_0_0_4px_var(--card-2),0_0_0_5px_var(--border)]"
              style={{ backgroundColor: tone.bg, color: tone.fg }}
            >
              {contact.avatar_url ? (
                <img
                  src={contact.avatar_url}
                  alt={displayName}
                  loading="lazy"
                  className="size-16 rounded-full object-cover"
                />
              ) : (
                initials
              )}
            </div>
            <h3 className="mt-3 truncate max-w-full font-heading text-base font-semibold text-foreground">
              {displayName}
            </h3>
            {contact.company && (
              <p className="mt-0.5 truncate max-w-full text-xs text-muted-foreground">
                {contact.company}
              </p>
            )}
          </div>

          {/* Phone */}
          <div className="mt-3 space-y-1.5">
            <button
              onClick={handleCopyPhone}
              style={{ cursor: "pointer" }}
              className="group flex w-full items-center gap-2.5 rounded-xl border border-border/60 bg-card-2/30 px-3 py-2 text-left text-sm text-foreground transition-colors hover:border-primary/35 hover:bg-card-2/60"
            >
              <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-brand-cyan/12 text-brand-cyan">
                <Phone className="size-3.5" />
              </span>
              <span className="flex-1 truncate text-xs font-medium tabular-nums">
                {contactHandle(contact)}
              </span>
              {copied ? (
                <Check className="size-3.5 text-status-good" />
              ) : (
                <Copy className="size-3.5 text-muted-foreground opacity-70 transition-opacity group-hover:opacity-100" />
              )}
            </button>

            {contact.email && (
              <div className="flex items-center gap-2.5 rounded-xl border border-border/60 bg-card-2/30 px-3 py-2 text-sm">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-brand-violet/12 text-brand-violet">
                  <Mail className="size-3.5" />
                </span>
                <span className="truncate text-xs text-muted-foreground">
                  {contact.email}
                </span>
              </div>
            )}
          </div>

          {/* Divider */}
          <div className="my-4 border-t border-border/70" />

          {/* Tags */}
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 px-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                <TagIcon className="size-3 text-brand-violet" />
                {tSidebar("tags")}
              </div>
              {canManageContactTags && (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    disabled={savingTags}
                    style={{ cursor: savingTags ? "not-allowed" : "pointer" }}
                    className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-card-2/50 px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:border-primary/40 hover:text-primary disabled:opacity-50"
                  >
                    <Plus className="h-3 w-3" />
                    {tSidebar("addTags")}
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-56 border-border bg-popover">
                    <DropdownMenuGroup>
                      <DropdownMenuLabel className="text-xs text-muted-foreground">
                        {tSidebar("availableTags")}
                      </DropdownMenuLabel>
                      {allTags.length === 0 ? (
                        <DropdownMenuItem disabled className="text-xs text-muted-foreground">
                          {tSidebar("noAvailableTags")}
                        </DropdownMenuItem>
                      ) : (
                        allTags.map((tag) => (
                          <DropdownMenuCheckboxItem
                            key={tag.id}
                            checked={tags.some((assigned) => assigned.id === tag.id)}
                            onCheckedChange={() => void handleToggleTag(tag.id)}
                            disabled={savingTags}
                            style={{ cursor: savingTags ? "default" : "pointer" }}
                            className="text-sm text-popover-foreground"
                          >
                            <span
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{ backgroundColor: tag.color }}
                            />
                            <span className="truncate">{tag.name}</span>
                          </DropdownMenuCheckboxItem>
                        ))
                      )}
                    </DropdownMenuGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
            <div className="mt-2 flex flex-wrap gap-1">
              {tags.length === 0 ? (
                <p className="px-1 text-xs text-muted-foreground">{tSidebar("noTags")}</p>
              ) : (
                tags.map((tag) => (
                  <span
                    key={tag.contact_tag_id}
                    className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold"
                    style={{
                      backgroundColor: `${tag.color}20`,
                      color: tag.color,
                      boxShadow: `inset 0 0 0 1px ${tag.color}40`,
                    }}
                  >
                    <span>{tag.name}</span>
                    {canManageContactTags && (
                      <button
                        type="button"
                        aria-label={tSidebar("removeTag", { tag: tag.name })}
                        title={tSidebar("removeTag", { tag: tag.name })}
                        onClick={() => void handleToggleTag(tag.id)}
                        disabled={savingTags}
                        style={{ cursor: savingTags ? "default" : "pointer" }}
                        className="rounded-full opacity-70 transition-opacity hover:opacity-100 disabled:opacity-40"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </span>
                ))
              )}
            </div>
          </div>

          {/* Divider */}
          <div className="my-4 border-t border-border/70" />

          {/* Active Deals */}
          <div>
            <div className="flex items-center gap-1.5 px-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              <DollarSign className="size-3 text-gold" />
              {tSidebar("deals")}
            </div>
            <div className="mt-2 space-y-2">
              {deals.length === 0 ? (
                <p className="px-1 text-xs text-muted-foreground">{tSidebar("noDeals")}</p>
              ) : (
                deals.map((deal) => (
                  <div
                    key={deal.id}
                    className="rounded-xl border border-border/60 bg-card-2/40 px-3 py-2.5"
                  >
                    <p className="truncate text-sm font-medium text-foreground">
                      {deal.title}
                    </p>
                    <div className="mt-1.5 flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-gold tabular-nums">
                        {deal.currency ?? "$"}
                        {deal.value.toLocaleString()}
                      </span>
                      {deal.stage && (
                        <span
                          className="truncate rounded-full px-2 py-0.5 text-[10px] font-medium"
                          style={{
                            backgroundColor: `${deal.stage.color}20`,
                            color: deal.stage.color,
                          }}
                        >
                          {deal.stage.name}
                        </span>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Divider */}
          <div className="my-4 border-t border-border/70" />

          {/* Notes */}
          <div>
            <div className="flex items-center gap-1.5 px-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              <StickyNote className="size-3 text-brand-orange" />
              {tSidebar("notes")}
            </div>
            <div className="mt-2">
              <div className="flex gap-2">
                <textarea
                  value={newNote}
                  onChange={(e) => setNewNote(e.target.value)}
                  placeholder={tSidebar("addNotePlaceholder")}
                  rows={2}
                  className="flex-1 resize-none rounded-xl border border-border/80 bg-background/50 px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground/75 outline-none transition-[border-color,box-shadow] focus:border-primary/50 focus:ring-2 focus:ring-primary/15"
                />
                <Button
                  size="sm"
                  className="size-9 shrink-0 rounded-xl p-0"
                  onClick={handleAddNote}
                  disabled={!newNote.trim() || addingNote}
                >
                  <Plus className="h-3 w-3" />
                </Button>
              </div>

              <div className="mt-2 space-y-2">
                {notes.map((note) => (
                  <div
                    key={note.id}
                    className="rounded-xl border border-border/60 bg-card-2/40 px-3 py-2"
                  >
                    <p className="whitespace-pre-wrap text-xs text-foreground/85">
                      {note.note_text}
                    </p>
                    <p className="mt-1 text-[10px] text-muted-foreground">
                      {format(new Date(note.created_at), "PP HH:mm", { locale: dateLocale })}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </ScrollArea>
    </div>
  );
}
