"use client";

import posthog from "posthog-js/dist/module.no-external";
import { useEffect, useRef, type MouseEvent, type ReactNode } from "react";
import { productionOrigins } from "@/lib/hosts";
import { parseWebUrl, posthogConfig } from "@/lib/posthog-config";

const landingUrl = productionOrigins.app + "/";
const campaignKeys = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "utm_id",
  "utm_source_platform",
];
const sdkProperties = [
  "distinct_id",
  "$device_id",
  "$session_id",
  "$window_id",
  "$pageview_id",
  "$process_person_profile",
  "$lib",
  "$lib_version",
  "$browser",
  "$device_type",
  "$os",
];

function isLandingPage() {
  return window.location.origin === productionOrigins.app && window.location.pathname === "/";
}

let initialized = false;

function capture(event: "$pageview" | "demo_clicked" | "get_started_clicked", location?: string) {
  const config = posthogConfig();
  if (!config || !isLandingPage()) return;

  if (!initialized) {
    posthog.init(config.token, {
      api_host: config.host,
      persistence: "localStorage",
      persistence_name: "shiftbook_landing",
      person_profiles: "never",
      autocapture: false,
      capture_pageview: false,
      capture_pageleave: false,
      capture_dead_clicks: false,
      capture_performance: false,
      enable_heatmaps: false,
      disable_session_recording: true,
      advanced_disable_flags: true,
      disable_external_dependency_loading: true,
      request_batching: false,
      save_campaign_params: false,
      save_referrer: false,
      get_current_url: () => landingUrl,
      before_send: (payload) => {
        if (!payload || !isLandingPage()) return null;
        if (!["$pageview", "demo_clicked", "get_started_clicked"].includes(payload.event)) return null;

        // The SDK enriches events before this hook. Keep known fields only.
        const referrer = parseWebUrl(document.referrer);
        const properties: Record<string, unknown> = {
          token: config.token,
          $current_url: landingUrl,
          $pathname: "/",
          $host: window.location.hostname,
          $referrer: referrer?.origin ?? "$direct",
          $referring_domain: referrer?.hostname ?? "$direct",
        };
        for (const key of sdkProperties) {
          const value = payload.properties?.[key];
          if (value !== undefined) properties[key] = value;
        }

        const query = new URLSearchParams(window.location.search);
        for (const key of campaignKeys) {
          const value = query.get(key);
          if (value) properties[key] = value.slice(0, 256);
        }
        if (payload.event !== "$pageview") {
          properties.cta_location = payload.properties?.cta_location;
        }

        return { event: payload.event, uuid: payload.uuid, timestamp: payload.timestamp, properties };
      },
    });
    initialized = true;
  }

  // The pricing CTA performs a native form navigation. Send before it unloads.
  posthog.capture(event, location ? { cta_location: location } : undefined, { transport: "sendBeacon" });
}

function captureCta(event: MouseEvent<HTMLDivElement>) {
  if (!(event.target instanceof Element)) return;
  const cta = event.target.closest<HTMLElement>("[data-cta-event][data-cta-location]");
  if (!cta || !event.currentTarget.contains(cta)) return;
  if (event.type === "auxclick" && (event.button !== 1 || cta.tagName !== "A")) return;

  const { ctaEvent, ctaLocation } = cta.dataset;
  if (ctaLocation !== "header" && ctaLocation !== "hero" && ctaLocation !== "pricing") return;
  if (ctaEvent === "demo_clicked" || ctaEvent === "get_started_clicked") {
    capture(ctaEvent, ctaLocation);
  }
}

export function LandingAnalytics({ children, className }: { children: ReactNode; className: string }) {
  const viewed = useRef(false);

  useEffect(() => {
    if (!viewed.current) {
      viewed.current = true;
      capture("$pageview");
    }
    const onPageShow = (event: PageTransitionEvent) => {
      // A return from the back/forward cache restores the document without remounting.
      if (event.persisted) capture("$pageview");
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  return <div className={className} onClick={captureCta} onAuxClick={captureCta}>{children}</div>;
}
