# Actual designer-order assembly compatibility

The production order assembler emits exactly {"designer_assembly_version":1}. Trade-retention review previously treated that legitimate marker as unknown metadata. The accepted source is now restricted to the empty object or that exact one-field marker; extra private/unknown fields still stop metadata preparation before native work.

The archived source stores its original order metadata, and source-hash reconstruction uses that exact value. The restricted public marker preserves the assembly version alongside the purpose/expiry marker, so normal order-intent binding and future source verification remain consistent. Amounts, stock facts and immutable final delivery receipts are unchanged. The coordinator is allowed only the existing lease-bound read-only retention-proof lookup; it receives no private contact payload grant.

The formal-delivery fixture now uses the actual createDesignerOrderAssembly path, including its quote, item binding, stock mutation and metadata, instead of rebuilding an approximate order manually. Thirty-five tests passed, zero skipped, including actual five-minute expiry/second absence observation, a shared final copy, future-copy preservation, contact expiry and rejection of extra metadata next to the valid marker. Affected strict TypeScript checks passed. An earlier 34-test backward-compatibility run also passed before the realistic fixture was added.

This is source compatibility and bounded retention evidence, not a real payment transaction, production rollout, or whole-account acceptance claim. Original 31 dirty tracked files remain unchanged.
