// Explicit privacy columns; numeric transaction facts/status and unrelated actors are not rewritten.
export const casePrivacyColumns={
  "after_sale_requests": [
    "reason",
    "consumer_evidence",
    "merchant_response",
    "platform_decision",
    "return_address",
    "return_tracking_carrier",
    "return_tracking_no",
    "inspection_note",
    "replacement_tracking_carrier",
    "replacement_tracking_no"
  ],
  "after_sale_events": [
    "note",
    "evidence",
    "source_event_key"
  ],
  "after_sale_messages": [
    "body",
    "attachments",
    "source_event_key"
  ],
  "content_reports": [
    "details",
    "resolution",
    "request_fingerprint",
    "source_event_key"
  ],
  "content_moderation_appeals": [
    "reason",
    "resolution_note",
    "source_event_key"
  ],
  "content_moderation_events": [
    "reason",
    "metadata",
    "source_event_key"
  ]
} as const;
