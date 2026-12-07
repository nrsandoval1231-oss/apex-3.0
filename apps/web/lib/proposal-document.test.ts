import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  createProposalDocument,
  proposalCustomerDisclosures,
  proposalDateLabel,
  proposalFooterLabel,
  proposalPages,
  proposalPoolFeatures,
  materialCategory,
  PROPOSAL_MATERIALS_PENDING,
  renderProposalEntry,
  safeProposalPhoto,
  PROPOSAL_TO_BE_CONFIRMED,
  renderProposalHtml,
  validateProposalDocument,
} from "./proposal-document";
import {
  proposalEventText,
  proposalExpiryLabel,
  proposalStatusText,
} from "./proposal-labels";
import {
  customerMarkup,
  customerTextProblems,
  INTERNAL_MESSAGES,
  visibleHtmlText,
} from "./proposal-test-support";

import { logo, planImage, PROPOSAL_ASSET_MANIFEST } from "./proposal-assets";
import {
  isProposalDate,
  PROPOSAL_LIMITS,
} from "../../../packages/domain/src/proposal";
import { documentFixture } from "./proposal-test-fixture";
import {
  detectPoolFeatures,
  DEFAULT_PROPOSAL_PALETTE,
  PLAN_PAINTED_NOTE,
  PROPOSAL_PALETTES,
} from "./proposal-art";

describe("customer-safe architectural proposal document", () => {
  it("pins the one-colour charcoal lockup, derived from the official one, and sets it unframed", async () => {
    expect(logo.width).toBe(774);
    expect(logo.height).toBe(228);
    expect(logo.originalSha256).toBe(
      "2da2dcea33383e81e00ba10b413615fe9022cf7d4a73a08c4a9b9c47864c6646",
    );
    expect(logo.sha256).toBe(
      "914be07737867456ca3d0b6fe4185c9d947417bfe2fd5d89b35704a60305c4ec",
    );
    expect(PROPOSAL_ASSET_MANIFEST.logo.sha256).toBe(logo.sha256);
    expect(PROPOSAL_ASSET_MANIFEST.planImage.sha256).toBe(planImage.sha256);
    const bytes = Uint8Array.from(atob(logo.base64), (c) => c.charCodeAt(0));
    const hash = Array.from(
      new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
      (value) => value.toString(16).padStart(2, "0"),
    ).join("");
    expect(hash).toBe(logo.sha256);
    const html = renderProposalHtml(documentFixture());
    expect(html).toContain('class="brand"');
    expect(html).toContain('class="head-rule"');
    expect(html).toContain('width="774" height="228"');
    // No charcoal box behind the logo: it sits straight on the paper.
    expect(html).not.toContain("proposal-brand");
    expect(html).not.toContain("background:#2b2b2b");
  });

  it("embeds exactly the pinned asset files, and their hashes match", async () => {
    const sha = async (bytes: Uint8Array) =>
      Array.from(
        new Uint8Array(
          await crypto.subtle.digest("SHA-256", bytes as BufferSource),
        ),
        (value) => value.toString(16).padStart(2, "0"),
      ).join("");
    const decode = (base64: string) =>
      Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    for (const [asset, file] of [
      [logo, "assets/proposal/apex-designer-pools-charcoal.png"],
      [planImage, "assets/proposal/pool-plan-illustration-1200.jpg"],
    ] as const) {
      expect(await sha(decode(asset.base64))).toBe(asset.sha256);
      const onDisk = new Uint8Array(readFileSync(file));
      expect(decode(asset.base64)).toEqual(onDisk);
      expect(await sha(onDisk)).toBe(asset.sha256);
    }
    expect(planImage.sourceSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(PROPOSAL_ASSET_MANIFEST.planImage.sourceSha256).toBe(
      planImage.sourceSha256,
    );
    expect(
      await sha(
        new Uint8Array(
          readFileSync("public/media/generated/pool-design-sketch-1536.jpg"),
        ),
      ),
    ).toBe(planImage.sourceSha256);
  });
  it("renders the concept, investment and closing pages with escaped customer data and agreed money", () => {
    const doc = documentFixture();
    doc.customerName = '<script>alert("private")</script>';
    const html = renderProposalHtml(doc);
    for (const heading of [
      "Prepared for",
      "Your vision",
      "The Details",
      "A considered material palette",
      "Your investment",
      "Next steps",
    ])
      expect(html).toContain(heading);
    expect(html).toContain("USD 1,150.01");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("APEX Designer Pools");
    expect(html).toContain("data:image/png;base64,");
    expect(html).toContain("data:font/woff;base64,");
    expect(html.match(/<article /g)).toHaveLength(3);
    expect(html).toContain('class="vision-plan"');
    expect(html).toContain('<filter id="pp-wc"');
  });
  it("validates and allowlists projection rather than exposing internal fields", () => {
    const raw = {
      ...documentFixture(),
      supplierMargin: 42000,
      internalSupplierCosts: ["SECRET-SKU"],
    };
    const projected = createProposalDocument(raw);
    expect(projected).not.toHaveProperty("supplierMargin");
    expect(JSON.stringify(projected)).not.toContain("SECRET-SKU");
    expect(() =>
      validateProposalDocument({
        ...documentFixture(),
        investment: { ...documentFixture().investment, totalMinor: 1.25 },
      }),
    ).toThrow();
    expect(() =>
      validateProposalDocument({
        ...documentFixture(),
        investment: { currency: "USD", rows: [], totalMinor: 0 },
      }),
    ).toThrow();
    expect(() =>
      validateProposalDocument({ ...documentFixture(), customerName: "" }),
    ).toThrow();
    expect(() =>
      validateProposalDocument({
        ...documentFixture(),
        design: {
          ...documentFixture().design,
          geometry: { length: 20, width: 10 },
        },
      }),
    ).toThrow();
  });
  it("does not replace unavailable data with fictional products, artwork or totals", () => {
    const doc = {
      ...documentFixture(),
      design: null,
      materials: [],
      investment: null,
    };
    const html = renderProposalHtml(doc);
    expect(visibleHtmlText(html)).toContain(PROPOSAL_TO_BE_CONFIRMED);
    expect(html).not.toContain("Anderson");
    expect(html).not.toContain("122,751");
    expect(html).not.toContain("supplierMargin");
  });
  it("reconciles signed change-order credits while refusing negative customer totals", () => {
    const doc = documentFixture();
    doc.investment = {
      currency: "USD",
      rows: [
        { label: "Estimated cost", amountMinor: 10000 },
        { label: "Approved change-order credit", amountMinor: -1000 },
      ],
      totalMinor: 9000,
    };
    const html = renderProposalHtml(doc);
    expect(html).toContain("Approved change-order credit");
    expect(html).toContain("USD -10.00");
    expect(html).toContain("USD 90.00");
    expect(() =>
      validateProposalDocument({
        ...doc,
        investment: { ...doc.investment, totalMinor: 10000 },
      }),
    ).toThrow();
    expect(() =>
      validateProposalDocument({
        ...doc,
        investment: {
          currency: "USD",
          rows: [{ label: "Credit", amountMinor: -1000 }],
          totalMinor: -1000,
        },
      }),
    ).toThrow();
    expect(() =>
      validateProposalDocument({
        ...doc,
        investment: {
          ...doc.investment,
          rows: [
            {
              label: "Unsafe credit",
              amountMinor: -Number.MAX_SAFE_INTEGER - 1,
            },
          ],
        },
      }),
    ).toThrow();
  });
  it("accepts every bound the domain accepts and shares its date and geometry rules", () => {
    const doc = documentFixture();
    doc.customerName = "N".repeat(PROPOSAL_LIMITS.text);
    doc.scope.inclusions = Array.from(
      { length: PROPOSAL_LIMITS.list },
      (_, i) => `Inclusion ${i + 1}`,
    );
    doc.scope.allowances = [
      `${"D".repeat(PROPOSAL_LIMITS.text)} — ${"Q".repeat(PROPOSAL_LIMITS.text)}`,
    ];
    doc.materials = Array.from({ length: 60 }, (_, i) => ({
      name: `Finish ${i + 1} ${"x".repeat(300)}`,
      description: "d".repeat(5000),
    }));
    // Depth continuity uses the domain's relative tolerance, not a stricter absolute one.
    doc.design!.geometry!.profile = [
      { length: 10, startDepth: 9000, endDepth: 9000 },
      { length: 10, startDepth: 9000.0000005, endDepth: 9000 },
    ];
    // A date-only expiration lasts through that UTC day, even the day it was created.
    doc.expiresAt = doc.createdAt.slice(0, 10);
    expect(() => createProposalDocument(doc)).not.toThrow();
    expect(
      isProposalDate("2026-11-11T12:00:00.1234Z"),
      "the domain allows at most millisecond precision",
    ).toBe(false);
    for (const invalid of [
      { ...doc, createdAt: "2026-11-11T12:00:00.1234Z" },
      { ...doc, customerName: "N".repeat(PROPOSAL_LIMITS.text + 1) },
      {
        ...doc,
        scope: {
          ...doc.scope,
          inclusions: [...doc.scope.inclusions, "One too many"],
        },
      },
      {
        ...doc,
        design: {
          ...doc.design!,
          geometry: {
            ...doc.design!.geometry!,
            profile: [
              { length: 10, startDepth: 9000, endDepth: 9000 },
              { length: 10, startDepth: 9000.01, endDepth: 9000 },
            ],
          },
        },
      },
    ])
      expect(() => createProposalDocument(invalid)).toThrow();
  });
  const readyFixture = () => ({
    ...documentFixture(),
    readiness: "ready" as const,
    disclosures: proposalCustomerDisclosures("ready"),
    design: { ...documentFixture().design!, dimensionsVerified: true },
  });
  const emptyFixture = () => ({
    ...documentFixture(),
    design: null,
    materials: [],
    scope: { inclusions: [], exclusions: [], allowances: [] },
    investment: null,
    expiresAt: null,
  });
  const allProblems = (doc: ReturnType<typeof documentFixture>) => {
    const html = renderProposalHtml(doc);
    return [
      ...customerTextProblems(visibleHtmlText(html)),
      ...customerTextProblems(customerMarkup(html)),
    ];
  };

  it("reads as plain English for a preliminary and a ready proposal, markup and attributes included", () => {
    for (const doc of [documentFixture(), readyFixture()]) {
      const html = renderProposalHtml(doc);
      const text = visibleHtmlText(html);
      expect(allProblems(doc)).toEqual([]);
      expect(text).toContain("Version 2 · Ref aaaaaaaa");
      expect(text).toContain("Prepared November 11, 2026 (UTC)");
      expect(text).toContain(
        "This proposal expires December 11, 2026 at 12:00 UTC.",
      );
      // The legal meaning stays.
      expect(text).toContain(
        "Customer acknowledgment is not a signed construction contract.",
      );
      expect(text).toContain(
        "Acknowledgment records review of this exact proposal version. It is not a legally binding signature, contract execution, or authorization to begin construction.",
      );
      expect(text).toContain(
        "Milestones and construction dates require a separately confirmed schedule.",
      );
      expect(text).toContain(
        "A separate authorized construction contract is required.",
      );
      expect(text).toContain(
        "This is a cost-plus estimate, subject to the terms and qualifications of any agreement you sign with APEX. This proposal does not replace any such agreement.",
      );
      expect(text).toContain(
        "The scope of this proposal is limited to the items listed in this version.",
      );
      expect(text).toContain("USD 1,150.01");
    }
    const preliminary = visibleHtmlText(renderProposalHtml(documentFixture()));
    expect(preliminary).toContain(
      "This is a preliminary, nonbinding proposal. Some information may be missing, and details and assumptions are still being confirmed with your APEX team.",
    );
    expect(preliminary).toContain("Preliminary, nonbinding proposal");
    expect(preliminary).toContain("Preliminary selections. Final materials");
    expect(visibleHtmlText(renderProposalHtml(readyFixture()))).not.toContain(
      "nonbinding proposal",
    );
  });

  it("says what is still to be confirmed instead of leaving it out, and numbers pages correctly", () => {
    const doc = emptyFixture();
    expect(allProblems(doc)).toEqual([]);
    const text = visibleHtmlText(renderProposalHtml(doc));
    // Site, design, Included, Not included, Allowances, Investment. The materials line has
    // its own wording and is not counted.
    expect(text.split(PROPOSAL_TO_BE_CONFIRMED).length - 1).toBe(6);
    expect(text).toContain(PROPOSAL_MATERIALS_PENDING);
    expect(text).not.toContain("expires");
    const pages = renderProposalHtml(doc).match(/\d+ \/ (\d+)<\/span>/g);
    expect(pages).toEqual([1, 2].map((n) => `${n} / 2</span>`));
    // A ready proposal lists Included always, and the others only when it has them.
    const ready = readyFixture();
    ready.scope = { inclusions: [], exclusions: [], allowances: [] };
    expect(proposalPages(ready).details.lists).toEqual([
      { title: "Included", items: [PROPOSAL_TO_BE_CONFIRMED] },
    ]);
    const preliminary = proposalPages(emptyFixture()).details.lists;
    expect(preliminary.map((list) => list.title)).toEqual([
      "Included",
      "Not included",
      "Allowances",
    ]);
  });

  it("labels unverified and missing dimensions plainly, and the plan figure as preliminary", () => {
    const unverified = proposalPages(documentFixture()).vision.design.join(" ");
    expect(unverified).toContain(
      "Preliminary dimensions, not for construction: 20 × 10 ft. Depth: 4 ft throughout.",
    );
    expect(unverified).toContain(
      "Final dimensions will be confirmed with your APEX team.",
    );
    const html = renderProposalHtml(documentFixture());
    // The one illustrated figure is labelled in text and for screen readers.
    expect(
      html.split('aria-label="Preliminary plan, not for construction.').length -
        1,
    ).toBe(1);
    expect(
      html.split(">Preliminary plan, not for construction</span>").length - 1,
    ).toBe(1);
    const verified = renderProposalHtml(readyFixture());
    expect(verified).not.toContain("Preliminary plan, not for construction");
    expect(verified).toContain(
      'aria-label="Plan drawing of your pool showing its length and width.',
    );
    expect(proposalPages(readyFixture()).vision.design.join(" ")).toContain(
      "Dimensions: 20 × 10 ft.",
    );
    const noGeometry = documentFixture();
    delete noGeometry.design!.geometry;
    expect(proposalPages(noGeometry).vision.design).toContain(
      "Dimensions: To be confirmed with your APEX team.",
    );
    expect(renderProposalHtml(noGeometry)).not.toContain('class="vision-plan"');
  });

  it("describes materials, the estimate and its cautions without hiding anything", () => {
    const ready = readyFixture();
    expect(proposalPages(ready).details.intro).toEqual([
      "Materials for your project.",
    ]);
    const none = readyFixture();
    none.materials = [
      {
        name: "No product selections",
        description: "No specific products or finishes apply to this proposal.",
        noneApply: true,
      },
    ];
    expect(proposalPages(none).details.entries[0].spec).toBe(
      "No specific products or finishes apply to this proposal.",
    );
    const noted = documentFixture();
    noted.investment!.notes = [
      "Some taxes are not included in this estimate.",
      "This is a preliminary estimate.",
    ];
    const text = visibleHtmlText(renderProposalHtml(noted));
    expect(text).toContain("Some taxes are not included in this estimate.");
    expect(text).toContain("This is a preliminary estimate.");
    expect(allProblems(noted)).toEqual([]);
  });

  it("describes the depth profile in words", () => {
    const doc = documentFixture();
    doc.design!.geometry!.profile = [
      { length: 20, startDepth: 3, endDepth: 8 },
    ];
    expect(proposalPages(doc).vision.design.join(" ")).toContain(
      "Depth: slopes from 3 ft to 8 ft along the 20 ft length.",
    );
    doc.design!.geometry!.profile = [
      { length: 8, startDepth: 3, endDepth: 5 },
      { length: 12, startDepth: 5, endDepth: 5 },
    ];
    expect(proposalPages(doc).vision.design.join(" ")).toContain(
      "Depth, from one end to the other: 8 ft sloping from 3 ft to 5 ft deep, then 12 ft at 5 ft deep.",
    );
  });

  it("states expiry in UTC, never as a promise of access, and labels dates without the reader's zone", () => {
    expect(proposalExpiryLabel("2026-12-11")).toBe(
      "This proposal expires December 11, 2026 (end of day UTC).",
    );
    expect(proposalExpiryLabel("2026-12-11T17:05:00.000Z")).toBe(
      "This proposal expires December 11, 2026 at 17:05 UTC.",
    );
    expect(proposalDateLabel("2026-12-01T23:59:59.000Z")).toBe(
      "December 1, 2026",
    );
    expect(proposalFooterLabel(documentFixture())).toBe(
      "Version 2 · Ref aaaaaaaa · Prepared November 11, 2026 (UTC)",
    );
  });

  it("never calls an acknowledgment an acceptance and labels every status and history entry plainly", () => {
    const statuses = [
      "shared",
      "customer-review",
      "accepted",
      "revision-requested",
      "declined",
      "expired",
      "superseded",
    ];
    expect(statuses.map(proposalStatusText)).toEqual([
      "Open for review",
      "Open for review",
      "Review acknowledged",
      "Changes requested",
      "Declined",
      "Expired",
      "Replaced by a newer version",
    ]);
    for (const type of [
      ...statuses,
      "view",
      "comment",
      "change-request",
      "acknowledge",
      "decline",
      undefined,
    ]) {
      const label = proposalEventText(type);
      expect(label).not.toMatch(/accept/i);
      expect(label).not.toContain("-");
    }
    expect(proposalEventText("acknowledge")).toBe("Review acknowledged");
  });

  it("catches every internal domain, estimate and source message if one ever reached a homeowner", () => {
    for (const message of INTERNAL_MESSAGES) {
      expect(
        customerTextProblems(`Intro ${message} Outro`),
        message,
      ).not.toEqual([]);
      expect(
        customerTextProblems(
          visibleHtmlText(`<p>${message.replaceAll(" ", "\n ")}</p>`),
        ),
        message,
      ).not.toEqual([]);
    }
    // The plain wording that replaces them is itself clean.
    for (const plain of [
      ...proposalCustomerDisclosures("preliminary"),
      PROPOSAL_TO_BE_CONFIRMED,
      "Some taxes are not included in this estimate.",
      "Taxes are not included in this estimate.",
      "This is a preliminary estimate.",
    ])
      expect(customerTextProblems(plain), plain).toEqual([]);
  });

  it("never contradicts itself about materials, and never implies substitutes were chosen", () => {
    const noProducts = {
      name: "No product selections",
      description: "No specific products or finishes apply to this proposal.",
      noneApply: true,
    };
    for (const readiness of ["ready", "preliminary"] as const) {
      const doc = { ...documentFixture(), readiness, materials: [noProducts] };
      doc.disclosures = proposalCustomerDisclosures(readiness);
      // No introduction above the record, and no "preliminary selections" beside it.
      expect(proposalPages(doc).details.intro).toEqual([]);
      const text = visibleHtmlText(renderProposalHtml(doc));
      expect(text).not.toContain("Materials for your project.");
      expect(text).not.toContain("Preliminary selections");
    }
    // The same record as the previous renderer wrote it into a stored document.
    const old = {
      ...documentFixture(),
      materials: [
        {
          name: "No product selections apply to this proposal",
          description:
            "The estimator recorded that no product selections apply to this proposal.",
          provenance: "Not applicable",
        },
      ],
    };
    expect(proposalPages(old).details.intro).toEqual([]);
    // Missing or unconfirmed materials say so and that nothing was substituted.
    const missing = { ...documentFixture(), materials: [] };
    expect(proposalPages(missing).details.intro).toEqual([
      "Material selections will be confirmed with your APEX designer.",
      "No substitute products have been assumed.",
    ]);
    expect(proposalPages(documentFixture()).details.intro).toEqual([
      "Preliminary selections. Final materials will be confirmed with your APEX team.",
      "No substitute products have been assumed.",
    ]);
    expect(proposalPages(readyFixture()).details.intro).toEqual([
      "Materials for your project.",
    ]);
  });

  it("does not call confirmed materials preliminary because something else is", () => {
    const confirmed = { ...documentFixture(), materialsVerified: true };
    expect(confirmed.readiness).toBe("preliminary");
    // Section text, HTML and (via the shared sections) the PDF all agree.
    expect(proposalPages(confirmed).details.intro).toEqual([
      "Materials for your project.",
    ]);
    const html = visibleHtmlText(renderProposalHtml(confirmed));
    expect(html).not.toContain("Preliminary selections");
    // The rest of the proposal still says it is preliminary.
    expect(html).toContain("Preliminary, nonbinding proposal");
    // Materials that are not verified, or a stored document with no flag, read as before.
    for (const flag of [false, undefined]) {
      const doc = { ...documentFixture(), materialsVerified: flag };
      expect(proposalPages(doc).details.intro).toEqual([
        "Preliminary selections. Final materials will be confirmed with your APEX team.",
        "No substitute products have been assumed.",
      ]);
    }
    expect(
      createProposalDocument(
        JSON.parse(
          JSON.stringify({ ...documentFixture(), materialsVerified: true }),
        ),
      ).materialsVerified,
    ).toBe(true);
  });

  it("uses the agreed wording for the preliminary notice and the agreement qualifier", () => {
    expect(proposalCustomerDisclosures("preliminary")[0]).toBe(
      "This is a preliminary, nonbinding proposal. Some information may be missing, and details and assumptions are still being confirmed with your APEX team.",
    );
    expect(proposalPages(readyFixture()).investment.paragraphs[0]).toBe(
      "This is a cost-plus estimate, subject to the terms and qualifications of any agreement you sign with APEX. This proposal does not replace any such agreement.",
    );
  });

  it("labels unknown states neutrally and the opening of a proposal as opened", () => {
    expect(proposalStatusText("something-new")).toBe("Status unavailable");
    expect(proposalStatusText(undefined as unknown as string)).toBe(
      "Status unavailable",
    );
    expect(proposalEventText("customer-review")).toBe("Opened");
    expect(proposalEventText("shared")).toBe("Shared with you");
    expect(proposalEventText("something-new")).toBe("Response recorded");
  });

  // A document exactly as the previous renderer's generation stored it: internal wording in
  // its disclosures, the old labels and the full technical hash.
  const storedByPreviousRenderer = {
    schemaVersion: 1,
    id: "11111111-1111-4111-8111-111111111111",
    version: 3,
    createdAt: "2026-11-20T15:30:00.000Z",
    expiresAt: "2026-12-20T00:00:00.000Z",
    customerName: "Fictional Stored Homeowner",
    title: "Fictional stored opportunity",
    siteAddress: "1 Fictional Way, Lubbock, TX 79401",
    readiness: "preliminary",
    disclosures: [
      "Preliminary, nonbinding proposal. Missing information and assumptions require review.",
      "Link the project property so the proposal names the site.",
      "Customer acknowledgment is not a signed construction contract. No schedule or contractual execution is implied.",
    ],
    vision: "A quiet outdoor setting.",
    design: {
      title: "Stored design",
      description: "Stored measured rectangle",
      dimensionsVerified: false,
      geometry: {
        schemaVersion: 1,
        unit: "ft",
        length: 20,
        width: 10,
        profile: [{ length: 20, startDepth: 4, endDepth: 4 }],
      },
    },
    materials: [
      {
        name: "Stored finish",
        description: "Stored description",
        provenance: "Stored maker",
      },
    ],
    scope: {
      inclusions: ["Stored inclusion"],
      exclusions: [],
      allowances: ["Stored allowance — Subject to selection"],
    },
    investment: {
      currency: "USD",
      rows: [
        { label: "Customer reimbursable cost", amountMinor: 100000 },
        { label: "Builder fee", amountMinor: 15000 },
      ],
      totalMinor: 115000,
    },
    nextSteps: [
      "Review the design, scope and material selections with your APEX team.",
      "Acknowledgment records proposal review only. A separate authorized construction contract is required.",
    ],
    contentHash: "b".repeat(64),
  };
  it("still parses and renders a document stored by the previous renderer, returning it unchanged", () => {
    const stored = JSON.parse(JSON.stringify(storedByPreviousRenderer));
    const parsed = createProposalDocument(stored);
    // An issued version is never rewritten: every stored field comes back as stored.
    expect(parsed).toEqual(storedByPreviousRenderer);
    expect(JSON.stringify(parsed)).toBe(
      JSON.stringify(storedByPreviousRenderer),
    );
    expect(renderProposalHtml(parsed)).toContain("Stored finish");
    expect(parsed.investment!.totalMinor).toBe(115000);
    expect(parsed.contentHash).toBe("b".repeat(64));
  });
  describe("three-page layout", () => {
    const rich = () => {
      const doc = documentFixture();
      doc.scope.inclusions = [
        "Raised spa",
        "Sun shelf with loungers",
        "Deck bubblers",
        "Plaster interior",
      ];
      return doc;
    };
    it("moves the acknowledgment and legal wording to the last page, verbatim", () => {
      const doc = documentFixture();
      const html = renderProposalHtml(doc);
      const [cover, investment, closing] = html
        .split("<article ")
        .slice(1)
        .map(visibleHtmlText);
      for (const wording of doc.disclosures) {
        expect(cover).not.toContain(wording);
        expect(investment).not.toContain(wording);
        expect(closing).toContain(wording);
      }
      expect(investment).toContain("USD 1,150.01");
      expect(investment).toContain("Estimated total");
      expect(cover).toContain("Prepared for Fictional Test Homeowner");
      expect(cover).toContain("Fictional measured pool");
      expect(cover).toContain("Project site:");
    });
    it("draws the spa, sun shelf and bubblers only when the scope or selections say so", () => {
      const none = { spa: false, shelf: false, bubblers: false };
      expect(proposalPoolFeatures(documentFixture())).toEqual(none);
      expect(proposalPoolFeatures(rich())).toEqual({
        spa: true,
        shelf: true,
        bubblers: true,
      });
      // Prose in the vision or title never draws a feature; only inclusions and selections do.
      const prose = documentFixture();
      prose.vision = "A raised spa, a sun shelf and deck bubblers.";
      prose.title = "Spa and sun shelf retreat";
      expect(proposalPoolFeatures(prose)).toEqual(none);
      const material = documentFixture();
      material.materials = [{ name: "Raised spa tile", description: "Tile" }];
      expect(proposalPoolFeatures(material).spa).toBe(true);
    });
    it("reads each phrase of a scope item for what it really says", () => {
      const flags = (item: string) => detectPoolFeatures([item]);
      const none = { spa: false, shelf: false, bubblers: false };
      expect(flags("A spa-like backyard retreat")).toEqual(none);
      expect(flags("No sun shelf")).toEqual(none);
      expect(flags("A sheer descent spillway wall")).toEqual(none);
      expect(flags("Demolish and remove the existing spa")).toEqual(none);
      expect(flags("space")).toEqual(none);
      expect(flags("Without deck bubblers")).toEqual(none);
      expect(flags("Raised spa with sun shelf")).toEqual({
        spa: true,
        shelf: true,
        bubblers: false,
      });
      // A negation in one item does not cancel the same feature in another.
      expect(detectPoolFeatures(["No spa", "Install a spa"]).spa).toBe(true);
      const doc = documentFixture();
      doc.scope.inclusions = ["Demolish and remove the existing spa"];
      expect(proposalPoolFeatures(doc)).toEqual(none);
    });
    it("ignores a feature the item excludes, defers or hands to others, wherever the words fall", () => {
      const none = { spa: false, shelf: false, bubblers: false };
      for (const [item, feature] of [
        ["Spa not included", "spa"],
        ["Spa excluded", "spa"],
        ["Spa (by others)", "spa"],
        ["Spa: excluded", "spa"],
        ["Optional spa", "spa"],
        ["Plumbing stub for future spa", "spa"],
        ["Spa ready plumbing", "spa"],
        ["Sun shelf — not in this phase", "shelf"],
        ["Deck jets omitted", "bubblers"],
      ] as const) {
        expect(detectPoolFeatures([item]), item).toEqual(none);
        expect(detectPoolFeatures([item])[feature]).toBe(false);
      }
      expect(detectPoolFeatures(["Spa and sun shelf removed"])).toEqual(none);
      expect(detectPoolFeatures(["Raised spa with spillway"])).toEqual({
        spa: true,
        shelf: false,
        bubblers: false,
      });
      expect(detectPoolFeatures(["Spa and sun shelf installed"])).toEqual({
        spa: true,
        shelf: true,
        bubblers: false,
      });
    });
    it("captions the plan as an illustration at every readiness, and says when it is not to scale", () => {
      for (const doc of [documentFixture(), readyFixture()]) {
        const html = renderProposalHtml(doc);
        expect(html).toContain("<figcaption>");
        expect(visibleHtmlText(html)).toContain(
          "Representative illustration — furnishings, planting, steps and finishes are illustrative; the scope and selections pages govern.",
        );
        expect(html).toContain(
          'Representative illustration — furnishings, planting, steps and finishes are illustrative; the scope and selections pages govern."',
        );
      }
      expect(
        visibleHtmlText(renderProposalHtml(documentFixture())),
      ).not.toContain("Not to scale.");
      const long = documentFixture();
      long.design!.geometry!.length = 200;
      long.design!.geometry!.profile = [
        { length: 200, startDepth: 4, endDepth: 4 },
      ];
      expect(visibleHtmlText(renderProposalHtml(long))).toContain(
        "govern. Not to scale.",
      );
      // The preliminary label is real, readable caption text, not text inside the drawing.
      expect(renderProposalHtml(documentFixture())).toContain(
        '<span class="plan-prelim">Preliminary plan, not for construction</span>',
      );
    });
    it("sets each real selection as an editorial entry, with no swatches, tiles or invented products", () => {
      const doc = documentFixture();
      doc.materials = [
        {
          name: "Fictional travertine coping",
          description: "Bullnose",
          productReference: "TRV-1",
          provenance: "Fictional Maker",
        },
        { name: "Ocean quartz interior finish", description: "Quartz plaster" },
        { name: "Fictional accent piece", description: "Hand finished" },
      ];
      expect(proposalPages(doc).details.entries).toEqual([
        {
          category: "Coping",
          name: "Fictional travertine coping",
          spec: "Bullnose · Product reference: TRV-1 · Manufacturer: Fictional Maker",
          photo: null,
        },
        {
          category: "Interior finish",
          name: "Ocean quartz interior finish",
          spec: "Quartz plaster",
          photo: null,
        },
        {
          category: "Selection",
          name: "Fictional accent piece",
          spec: "Hand finished",
          photo: null,
        },
      ]);
      const html = renderProposalHtml(doc, PROPOSAL_PALETTES[3]);
      expect(html.match(/<div class="entry"/g)).toHaveLength(3);
      for (const gone of [
        'class="board',
        'class="chip"',
        "Sample palette",
        "Tiles show texture",
        'class="entry-photo"',
      ])
        expect(html).not.toContain(gone);
      const text = visibleHtmlText(html);
      for (const shown of [
        "Fictional travertine coping",
        "Bullnose",
        "Product reference: TRV-1",
        "Coping",
      ])
        expect(text).toContain(shown);
    });
    it("shows a photo tile only for a selection that has a photo, and only from an embedded image", () => {
      const doc = documentFixture();
      doc.materials = [
        { name: "Fictional travertine coping", description: "Bullnose" },
        { name: "Ocean quartz interior finish", description: "Quartz plaster" },
      ];
      const photo = {
        src: "data:image/png;base64,iVBORw0KGgo=",
        alt: "A sample of the travertine coping",
      };
      const html = renderProposalHtml(doc, DEFAULT_PROPOSAL_PALETTE, {
        photos: [photo, null],
      });
      expect(html.match(/class="entry-photo"/g)).toHaveLength(1);
      expect(html).toContain('alt="A sample of the travertine coping"');
      expect(
        proposalPages(doc, undefined, { photos: [photo] }).details.entries[0]
          .photo,
      ).toEqual(photo);
      expect(proposalPages(doc).details.entries.map((e) => e.photo)).toEqual([
        null,
        null,
      ]);
      const entry = proposalPages(doc).details.entries[0];
      for (const src of [
        "https://example.com/a.png",
        "javascript:alert(1)",
        "data:image/svg+xml;base64,PHN2Zz4=",
        'data:image/png;base64,AAAA"onerror="x',
      ]) {
        expect(safeProposalPhoto({ src, alt: "x" })).toBeNull();
        expect(
          renderProposalEntry({ ...entry, photo: { src, alt: "x" } }),
        ).not.toContain("entry-photo");
      }
      expect(safeProposalPhoto({ src: photo.src, alt: " " })).toBeNull();
    });
    it("says plainly that selections are to be confirmed when the proposal names none", () => {
      const none = { ...documentFixture(), materials: [] };
      const details = proposalPages(none).details;
      expect(details.entries).toEqual([]);
      expect(details.intro).toEqual([
        PROPOSAL_MATERIALS_PENDING,
        "No substitute products have been assumed.",
      ]);
      expect(PROPOSAL_MATERIALS_PENDING).toBe(
        "Material selections will be confirmed with your APEX designer.",
      );
      const html = renderProposalHtml(none);
      expect(visibleHtmlText(html)).toContain(PROPOSAL_MATERIALS_PENDING);
      expect(html).not.toContain('class="entries"');
      // A confirmed "no product selections apply" record is shown as that record, nothing more.
      const noneApply = {
        ...readyFixture(),
        materials: [
          {
            name: "No product selections",
            description:
              "No specific products or finishes apply to this proposal.",
            noneApply: true,
          },
        ],
      };
      expect(proposalPages(noneApply).details.entries).toHaveLength(1);
      expect(renderProposalHtml(noneApply)).not.toContain('class="board"');
    });
    it("sets the pages as an editorial portfolio: headline, APEX subtitle, project title, three scope columns, footer band", () => {
      const html = renderProposalHtml(documentFixture());
      expect(html).toContain(
        '<h1 id="section-0">Your <em>Private Retreat</em></h1>',
      );
      expect(html).toContain('<p class="project">Fictional measured pool</p>');
      const text = visibleHtmlText(html);
      for (const shown of [
        "A custom pool design by APEX",
        "Custom pool design proposal",
        "Prepared for Fictional Test Homeowner",
        "APEX Designer Pools",
      ])
        expect(text).toContain(shown);
      expect(html).toContain("font-family:'Cormorant Garamond'");
      // The project title is the customer's own words, shown escaped and unchanged.
      expect(
        renderProposalHtml({
          ...documentFixture(),
          title: "A <b>big</b> yard",
        }),
      ).toContain('<p class="project">A &lt;b&gt;big&lt;/b&gt; yard</p>');
      // Three scope columns with line icons per real item, none for a "to be confirmed" line.
      expect(html.match(/<section class="scope">/g)).toHaveLength(3);
      expect(html).toContain('aria-hidden="true"><circle');
      const empty = renderProposalHtml(emptyFixture());
      expect(empty).toContain(
        '<li class="pending">To be confirmed with your APEX team.</li>',
      );
      expect(empty).not.toContain("<li><svg");
      expect(html).toContain(
        '<div class="foot"><footer><span>APEX Designer Pools</span>',
      );
    });
    it("keeps the plan's aspect ratio and labels the dimensions lightly", () => {
      const html = renderProposalHtml(documentFixture());
      const box = html.match(
        /class="vision-plan" viewBox="0 0 ([\d.]+) ([\d.]+)"/,
      );
      expect(box).not.toBeNull();
      const [w, h] = [Number(box![1]), Number(box![2])];
      // 20 x 10 ft: the pool is 2:1 inside a canvas of fixed margins.
      const poolW = w - 168,
        poolH = h - 168;
      expect(poolW / poolH).toBeCloseTo(2, 1);
      expect(html).toContain(">20 × 10 ft</text>");
    });
    it("is self-contained: no external images, links or scripts in the illustration", () => {
      const doc = rich();
      doc.scope.inclusions = doc.scope.inclusions.filter(
        (item) => !/shelf/i.test(item),
      );
      for (const html of [
        renderProposalHtml(rich()),
        renderProposalHtml(doc),
      ]) {
        expect(html).not.toMatch(/<img[^>]+src="https?:/);
        expect(html).not.toMatch(/(href|src)="https?:/);
        expect(html).not.toContain("<script");
      }
      expect(renderProposalHtml(doc)).toContain("<feTurbulence");
      expect(renderProposalHtml(doc)).toContain("<feDisplacementMap");
    });
    it("shows the painted illustration only for a spa with a sun shelf, with its captions", () => {
      const painted = renderProposalHtml(rich());
      expect(painted).toContain(
        '<img class="vision-plan" src="data:image/jpeg;base64,',
      );
      expect(painted).not.toContain('<svg class="vision-plan"');
      expect(painted).toContain(PLAN_PAINTED_NOTE.replace(/'/g, "&#39;"));
      expect(painted.split("Representative illustration").length - 1).toBe(2);
      expect(painted).toContain(
        'alt="Representative illustration of a pool with a spa and sun shelf; not your pool&#39;s layout. Preliminary plan, not for construction."',
      );
      expect(painted).toContain("Representative illustration");
      expect(painted).toContain('class="dim-pill"');
      expect(proposalPages(rich()).vision.plan?.raster).toBe(true);
      const drawn = rich();
      drawn.scope.inclusions = ["Raised spa"];
      const vector = renderProposalHtml(drawn);
      expect(vector).toContain('<svg class="vision-plan"');
      expect(vector).not.toContain("data:image/jpeg");
      expect(vector).not.toContain(PLAN_PAINTED_NOTE);
      expect(proposalPages(drawn).vision.plan?.raster).toBe(false);
    });
    it("falls back to the drawn plan when the scope rules out what the painting shows", () => {
      for (const excluded of [
        "Pergola not included",
        "Sheer descents excluded",
        "Water features by others",
        "Outdoor furniture not included",
        "Dining set not included",
        "Shade structure by others",
        "Ramada excluded",
        "Cabana not included",
        "Arbor not included",
        "Patio furniture not included",
      ]) {
        const doc = rich();
        doc.scope.exclusions = [excluded];
        expect(proposalPages(doc).vision.plan?.raster, excluded).toBe(false);
        expect(renderProposalHtml(doc)).toContain('<svg class="vision-plan"');
      }
      const unrelated = rich();
      unrelated.scope.exclusions = ["Permit approval not included"];
      expect(proposalPages(unrelated).vision.plan?.raster).toBe(true);
    });
    it("does not draw a spa the scope excludes or only preps", () => {
      expect(detectPoolFeatures(["Excludes spa"]).spa).toBe(false);
      expect(detectPoolFeatures(["Spa prep only"]).spa).toBe(false);
      expect(detectPoolFeatures(["Rough-in for spa"]).spa).toBe(false);
      for (const phrase of [
        "Spa by owner",
        "Spa (separate contract)",
        "Spa quoted separately",
        "Spa alternate",
        "Add alternate: spa",
        "Pre-plumb spa",
        "Pre-plumbed spa",
        "Spa allowance only",
        "Owner-supplied spa",
      ])
        expect(detectPoolFeatures([phrase]).spa, phrase).toBe(false);
      expect(detectPoolFeatures(["Raised spa with spillway"]).spa).toBe(true);
    });
    it("escapes customer text everywhere, including beside the illustration", () => {
      const doc = rich();
      doc.title = '<img src=x onerror="alert(1)">';
      doc.siteAddress = "<svg onload=alert(2)>";
      doc.materials = [
        { name: "<b>Finish</b> plaster", description: "<script>x()</script>" },
      ];
      const html = renderProposalHtml(doc);
      expect(html).not.toContain("<img src=x");
      expect(html).not.toContain("<svg onload");
      expect(html).not.toContain("<script>x()");
      expect(html).not.toContain("<b>Finish</b>");
      expect(html).toContain("&lt;b&gt;Finish&lt;/b&gt; plaster");
    });
    it("reads a selection's category from its own words", () => {
      const cat = (name: string) => materialCategory({ name, description: "" });
      expect(cat("Pebble finish")).toBe("interior");
      expect(cat("Glass mosaic tile")).toBe("waterline");
      expect(cat("Travertine coping")).toBe("coping");
      expect(cat("Paver decking")).toBe("decking");
      expect(cat("LED pool lights")).toBe("accents");
      expect(cat("Cedar pergola")).toBe("accents");
      // Deck jets are not decking, and "led" is only LED in capitals.
      expect(cat("Deck jets")).toBeNull();
      expect(cat("Deck bubblers")).toBeNull();
      expect(cat("Installed finish")).toBe("interior");
      expect(cat("Handled with care")).toBeNull();
      // The name decides before the description does.
      expect(
        materialCategory({
          name: "Travertine coping",
          description: "Matches the pool tile and decking",
        }),
      ).toBe("coping");
      expect(
        materialCategory({
          name: "Custom thing",
          description: "Paver decking",
        }),
      ).toBe("decking");
      expect(cat("Custom thing")).toBeNull();
    });
    it("follows the chosen palette in the plan's water and coping", () => {
      const coastal = renderProposalHtml(documentFixture());
      const monochrome = renderProposalHtml(
        documentFixture(),
        PROPOSAL_PALETTES[2],
      );
      // Water colours are the palette's own; the stone is the palette's, warmed to the parchment.
      expect(coastal).toContain(PROPOSAL_PALETTES[0].water.deep);
      expect(monochrome).toContain(PROPOSAL_PALETTES[2].water.deep);
      expect(monochrome).not.toContain(PROPOSAL_PALETTES[0].water.deep);
      expect(monochrome).not.toBe(coastal);
      expect(PROPOSAL_PALETTES).toHaveLength(4);
      expect(DEFAULT_PROPOSAL_PALETTE).toBe(PROPOSAL_PALETTES[0]);
      // Rendering is deterministic, so an issued version's bytes are reproducible.
      expect(renderProposalHtml(rich())).toBe(renderProposalHtml(rich()));
    });
  });
});
