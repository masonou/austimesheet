"use server";

import { requireWorkspace } from "@/lib/workspace";
import { sameOrigin, validUuid } from "@/lib/kiosk/server";
import type { VenueTutorialResult } from "@/lib/venue-tutorial";

export async function getVenueTutorial(org: string): Promise<VenueTutorialResult> {
  if (!await sameOrigin() || !validUuid(org)) return { error: "Refresh the page to check your setup progress." };
  const { client } = await requireWorkspace(org, "admin");
  const { data, error } = await client.rpc("venue_tutorial", { org });
  return error ? { error: "Couldn’t refresh your setup progress. Please try again." } : { state: data };
}

export async function saveVenueTutorial(org: string, minimize: boolean, dismiss: boolean): Promise<VenueTutorialResult> {
  if (!await sameOrigin() || !validUuid(org) || typeof minimize !== "boolean" || typeof dismiss !== "boolean")
    return { error: "Refresh the page before changing your tutorial." };
  const { client } = await requireWorkspace(org, "admin");
  const { data, error } = await client.rpc("set_venue_tutorial_preference", { org, minimize, dismiss });
  return error ? { error: "Couldn’t save your preference. Please try again." } : { state: data };
}
