# SkillConnect design system

Phase 0 defines a design foundation for the unified employee workspace. The existing workspace, messaging, administration and meeting interfaces are the baseline. The proposed tokens and patterns below guide future implementation. The current application remains dark-only.

## Product and design principles

Keep the daily work of employees fast, understandable and private. Use original Skillinabox branding, a consistent information architecture and familiar web controls. Apply these eight [Apple design principles](https://developer.apple.com/design/human-interface-guidelines/design-principles) to SkillConnect.

| Principle | Application |
| --- | --- |
| Purpose | Make reading, sending and finding work messages the primary actions. |
| Agency | Give employees control of their settings, drafts, shared media and destructive actions. |
| Responsibility | Respect employee privacy, authorization, accessibility and reliable feedback. |
| Familiarity | Keep recognizable channels, direct messages, search and keyboard shortcuts. |
| Flexibility | Support different devices, input methods, text sizes and appearance preferences. |
| Simplicity | Make the next action clear with a restrained visual hierarchy and progressive disclosure. |
| Craft | Align text, icons and controls consistently, including loading and error states. |
| Delight | Use thoughtful feedback and subtle transitions for meaningful interactions. |

## Brand and appearances

The project AGENTS.md, the existing logo in `apps/web/public/skillinabox-logo.png` and the current styles in `apps/web/src/app/globals.css` inform this palette. The project specifies approximate logo-derived colors for cyan #29BCE5, orange #F56622, yellow #FFBA35, gray #A7A9AC and charcoal #333333. All five remain provisional pending confirmation against the official Skillinabox brand guide. Preserve the supplied logo and its proportions. Use cyan for primary actions, selected states and links, orange for deliberate accent actions, and yellow for onboarding and warnings.

The following semantic roles preserve the current charcoal appearance and propose a corresponding light theme for a future implementation. Use CSS custom properties and semantic role names across components. Current baseline includes #191E23 background, #1B2026 rail, #21272E sidebar, #22272B surface and #F4F6F8 text. Other proposed values are design-system choices subject to component-level verification.

| Semantic role | Dark | Light | Use |
| --- | --- | --- | --- |
| background | #191E23 | #F4F6F8 | Workspace canvas |
| rail | #1B2026 | #E3E9EF | Navigation rail |
| sidebar | #21272E | #E9EDF2 | Conversation and module lists |
| surface | #22272B | #FFFFFF | Cards, dialogs, menus |
| input | #2C323A | #FFFFFF | Form control background |
| hover | #303945 | #E2E8EE | Interactive surface hover |
| text | #F4F6F8 | #191E23 | Primary text |
| muted | #B6C0CB | #465461 | Secondary text |
| dim | #9DA9B7 | #536372 | Metadata |
| border | #39424C | #C9D1D9 | Decorative section dividers |
| control-border | #788897 | #647585 | Essential control boundaries |
| link | #29BCE5 | #00657A | Links and text actions |
| focus | #29BCE5 | #00657A | Focus ring on neutral surfaces |
| selected | #1B4350 | #D9F2F9 | Selected rows |
| selected-text | #C2F5FF | #075369 | Selected row content |
| primary | #29BCE5 | #29BCE5 | Main filled action |
| on-primary | #102A34 | #102A34 | Primary action label |
| success | #68D391 | #176B43 | Success label and icon |
| warning | #FFBA35 | #835300 | Warning label and icon |
| danger | #F58B93 | #A12836 | Error and destructive action |

For a future appearance setting, support system preference as the initial selection and explicit Light, Dark and System modes. Scope native control color-scheme to the selected appearance. Test menus, emoji picker, rich text, tables, message actions, and the meeting stage in both appearances before enabling the setting. Media can retain a dark presentation surface with accessible controls.

## Typography and structure

The existing body uses Segoe UI, system-ui, sans-serif, 14px and 1.5 line height. Keep this stack across desktop and mobile. Use tabular numerals for counts and call durations. Allow system text scaling and long employee, channel or role names to wrap where necessary.

| Role | Size / line height | Weight |
| --- | --- | --- |
| Caption and timestamp | 12px / 16px | 400 |
| Body and control label | 14px / 21px | 400–500 |
| Mobile form input and comfortable body | 16px / 24px | 400 |
| Section heading | 20px / 28px | 600 |
| Page heading | 24–28px / 32–36px | 600–700 |

Use a 4px base spacing scale of 4, 8, 12, 16, 20, 24, 32, 40 and 48px. Use 8px between adjacent icon and label, 12–16px row padding, 16–24px card padding, and 24–32px between major sections. Use 6px radius for small controls, 8px for buttons and inputs, 12px for cards and 16px for large dialogs. Pills suit badges, avatars and status indicators.

Use elevation sparingly. Flat panels and dividers establish structure. A menu may use a small 0 4px 12px shadow, a modal a 0 16px 40px shadow. Tune shadow opacity for each appearance and keep visible edges where necessary. Restrict translucent materials to optional floating toolbars or overlays, with a solid fallback and contrast checked against the actual composite. Use opaque surfaces for message text, forms and permissions tables. Respect reduced transparency preferences where supported and forced-colors mode.

## Component patterns

- **Iconography.** Reuse the existing Hugeicons components and established project icons. Use consistent 16px, 20px and 24px sizes. Keep stroke weight consistent. Provide accessible names for icon-only actions and visible labels for ambiguous actions.
- **Buttons and inputs.** Use a filled primary action, neutral secondary action, and destructive styling only for genuine destructive operations. Indicate hover, active, focus, disabled and loading states. Keep labels visible, use associated form labels and contextual helper text, and connect inline errors programmatically. Prevent repeated submissions while awaiting a response.
- **Cards, tables and forms.** Group related content with a concise heading and clear action. Use semantic tables with accessible headers, expandable details or scrolling on narrow screens. Keep role permissions and settings easy to scan. Preserve dirty-form confirmation, validation and server authorization.
- **Navigation and sidebars.** Retain the existing rail, workspace sidebar and main panel. Preserve visible active context, unread indicators, independently scrolling lists, heading and anchored controls. Do not rely on color alone for selection. Provide keyboard-accessible disclosure controls.
- **Dialogs and popovers.** Use the existing dismiss, focus trap where modal, Escape and focus restoration behavior. Keep menus within the usable viewport and allow internal scrolling in short windows. Use a portal and existing positioning logic when applicable. Confirm destructive changes and unsaved edits.
- **Loading, empty, error and success.** Keep layout dimensions stable while loading and announce meaningful status changes. Provide useful empty-state actions only where authorized. Show actionable errors with safe retry when appropriate. Confirm success only after the actual operation succeeds. Preserve drafts and avoid exposing sensitive employee or message data.

## Responsive layout

The existing desktop layout uses a 56px top area, a 72px rail and a 266px workspace sidebar, with responsive rules around 1080, 920, 640 and 480px. Use those existing breakpoints where appropriate. Set actual breakpoints based on content overflow.

| Viewport | Layout intent |
| --- | --- |
| Desktop, 1024px and above | Three-region workspace and spacious content. |
| Tablet, 641–1023px | Compact rail, collapsible sidebar at the existing narrow-layout threshold, readable main content. |
| Mobile, 640px and below | Single primary view, accessible navigation drawer, responsive forms and reachable composer. |

Test 320, 375, 640, 768, 920, 1024 and 1440 CSS px, zoom and short viewport heights. Keep search, composer, menus and essential meeting controls reachable. Preserve screen aspect ratio during presentations and use a responsive participant strip. Test keyboard and touch alongside mouse.

## Accessibility and contrast

Target WCAG 2.2 AA. Test keyboard-only navigation, logical focus order, visible focus that is not obscured, accessible names, status announcements, 200% text resize, text spacing overrides and reflow at 320 CSS px. Choose 44px touch targets where practical and meet the 24 CSS px minimum target size or an applicable WCAG exception. Provide an alternative to dragging that works with a single pointer, alongside keyboard controls. Support increased contrast and reduced motion. Avoid conveying state solely through color, position or motion. Include screen reader testing, accessible authentication and applicable live and recorded media accessibility requirements in module reviews.

The following ratios were calculated from the proposed opaque sRGB foreground/background pairs using WCAG relative luminance and rounded to two decimals. Normal text needs at least 4.5:1, large text (24 CSS px or 18.67 CSS px bold) at least 3:1, and required control boundaries and state indicators at least 3:1. These measurements evaluate token pairs. Full component and appearance compliance requires implementation testing. [WCAG 2.2](https://www.w3.org/TR/WCAG22/) · [Text contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum) · [Non-text contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast)

| Foreground / background | Dark | Light |
| --- | ---: | ---: |
| text / background | 15.49 | 15.49 |
| text / surface | 13.91 | 16.78 |
| text / hover | 10.79 | 13.59 |
| muted / hover | 6.34 | 6.30 |
| dim / hover | 4.89 | 5.01 |
| link / hover | 5.24 | 5.41 |
| control-border / input | 3.55 | 4.75 |
| control-border / hover | 3.21 | 3.84 |
| focus / hover | 5.24 | 5.41 |
| selected-text / selected | 9.06 | 7.35 |
| on-primary / primary | 6.71 | 6.71 |
| success / hover | 6.30 | 5.28 |
| warning / hover | 6.86 | 5.31 |
| danger / hover | 5.01 | 5.92 |
| border / surface (decorative only) | 1.48 | 1.54 |

White text on raw brand cyan, orange and yellow measures 2.23, 3.09 and 1.70 respectively. Use dark charcoal #191E23 text for those accents (7.53, 5.44 and 9.85 respectively), or the measured on-primary token for cyan. Use a contrasting inner focus indicator or two-layer ring for filled accents since cyan on cyan is insufficient. Decorative borders alone cannot identify input boundaries. Verify opacity, disabled controls, overlays, real content, focus and forced-colors states individually.

## Implementation sequence

Adopt shared tokens and patterns incrementally with regression tests. Preserve authentication, RBAC, message authorization, media lifecycles and all existing features. Implement LIA only after all other functional modules have been completed and tested.
