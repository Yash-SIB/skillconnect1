# SkillConnect motion guidelines

Motion should communicate cause and effect, spatial relationships and state. Employees use the workspace throughout the day, so favor fast, predictable interactions. Preserve reading position, drafts and ongoing calls. These guidelines draw on the [reviewed Motion skill](https://github.com/emilkowalski/skills/tree/82d613b20ae1ef6e8c1951232d8f8edabf784f95/skills/apple-design) and the existing frontend. They introduce no runtime dependency.

## Feedback and timing

Use the following starting values for existing CSS transitions. Tune with keyboard, mouse, touch and reduced-motion testing.

| Interaction | Duration | Easing |
| --- | --- | --- |
| Immediate state and press indication | 0ms onset | Immediate |
| Press or hover cleanup | 100–140ms | ease-out |
| Small control or status transition | 140–180ms | cubic-bezier(0.2, 0, 0, 1) |
| Popover or modal | 180–240ms | cubic-bezier(0.2, 0, 0, 1) |
| Sidebar or drawer | 240–300ms | cubic-bezier(0.2, 0, 0, 1) |
| Exit | 120–180ms | ease-in |

Give immediate press feedback at pointer down and commit the action through its normal click or keyboard activation. Preserve cancellation when the pointer moves off the control. Keep focus and status changes immediate. Avoid having animation delay message sending, menu selection or a permission check.

Use spring behavior for interactive spatial movement only when a later implementation requires it. Start with a critically damped spring (damping ratio 1.0) and response around 0.3–0.4 seconds. Where a gesture needs momentum, test a roughly 0.8 damping ratio. Response describes spring behavior and does not guarantee a fixed completion time. Keep overshoot restrained and avoid it for text, dense lists and meeting controls. Use existing CSS and browser primitives until a separate dependency decision is approved.

## Interruptible transitions and gestures

- Start a new transition from the current visual state and cancel obsolete animation work. Repeated input should leave the interface in the latest requested state. When spring motion is used, preserve velocity between gesture release and settling.
- Drag-and-drop should capture the pointer where appropriate, distinguish click from drag with a small movement threshold, show a clear target, and restore the original position on cancel. Commit the change through the existing authorized action. Offer keyboard-accessible move controls.
- For swipes, respect natural scrolling and direction intent. Use hysteresis, constrained displacement, modest resistance at boundaries and velocity-aware settling only if necessary. Provide visible controls that expose the same functionality. Keep critical actions, including deletion and leaving a meeting, explicit.
- A modal may fade and subtly scale from its logical origin. A drawer may slide from its attached edge. Coordinate backdrop and panel timing, preserve focus trapping and restoration, and support Escape and outside dismissal where appropriate.
- Hover and press may change color, border or opacity immediately. Use subtle scale only on isolated controls where the surrounding layout and accessible hit target stay stable. Touch and keyboard need equivalent feedback.

## Accessibility

Honor `prefers-reduced-motion: reduce` in CSS and in any future JavaScript animation. Replace large translations, scaling, bouncing and parallax with immediate state changes or brief opacity transitions. Avoid continuous decorative animation and unexpected motion on incoming messages. Maintain the same state, focus, interaction and live announcements regardless of the transition. Use solid opaque materials when reduced transparency or forced colors requires them. Provide pause, stop or hide controls for applicable moving content and avoid flashing that exceeds WCAG thresholds. Provide a single-pointer alternative to dragging where required. In addition to the WCAG 2.2 AA target, adopt the AAA guidance on disabling nonessential interaction-triggered animation. [WCAG 2.2](https://www.w3.org/TR/WCAG22/)

## Performance and layout stability

- Prefer opacity and transforms, which can be composited without repeating layout or paint. Specify transition properties explicitly and avoid `transition: all`. Dimensions, margins and positional offsets can trigger repeated layout, while shadows, colors and filters may trigger paint. Reserve layout space for async content, avatars and loading states. Keep the composer, header, focus targets and reading position stable.
- Budget against the display refresh rate. At 60 Hz the browser has about 16.7 ms per frame and at 120 Hz about 8.3 ms, including scripting, style, layout, paint and compositing. Allow time for other workspace activity within that budget.
- Prefer CSS transitions or the Web Animations API for simple motion during navigation, hydration, fetching or message updates. Browsers may run eligible transformations and fades on the compositor. Acceleration depends on the browser and the actual animation.
- For gestures, batch visual updates with `requestAnimationFrame` if manual animation is needed. Read layout before applying visual writes and avoid repeated forced layout. Keep per-frame movement out of React state and avoid frequently updating inherited CSS variables across large subtrees. Update the moving element directly and commit application state through the normal interaction. Release animation frames, timers and listeners when their owner unmounts.
- Use `will-change` only for a measured frame or layer-promotion problem. Scope it to the moving element for the necessary interval and release it afterwards. Excess promoted layers consume GPU memory. Keep layers small, avoid animated large blur or shadow effects, and preserve a solid surface fallback. Avoid expensive visual effects on live media.
- Diagnose the cause with browser performance recordings. Check dropped frames, long tasks, repeated style/layout, paint and layer memory during animation. Profile on representative lower-powered devices and narrow viewports, including busy navigation, scrolling, reconnect and history pagination. Record what was measured and what still needs device testing.
- Frequent interactions (message send, reaction, menu, checkbox, navigating a channel) should be immediate or use the shortest meaningful transition. Avoid staggered message-list entrances, bouncing navigation, repeated skeleton transitions or animation on every incoming message.

This project guidance incorporates relevant performance principles from the [pinned upstream animation-performance reference](https://github.com/emilkowalski/skills/blob/82d613b20ae1ef6e8c1951232d8f8edabf784f95/skills/animation-performance/SKILL.md). Use existing browser primitives for Phase 0 guidance and review any future dependency separately.

## Active media continuity

The existing room lifecycle, track ownership and meeting state must remain stable during visual transitions. Keep layout choices (such as expanding the shared screen) in local view state and preserve the identity of the mounted room, participant and media track components. Reuse the current meeting stage and screen-sharing handling. Layout animations must never invoke disconnect, reconnect, republish or device capture operations.

Keep screen sharing aspect ratio and essential controls accessible throughout transitions. Minimize animations of video surfaces and avoid expensive filters on live media. Test local expansion independently in presenter and receiver browsers. Verify that leaving, organizer-only ending, browser-initiated screen-share stop, retrying devices and reduced motion continue to work. The existing synthetic, loopback-only media restrictions and unresolved admission revocation limitation continue to apply.

## Review checklist

Before each future UI change, check entry and exit behavior, repeated input, interruption, keyboard and touch, reduced motion, narrow and short viewports, layout stability and media continuity. Record actual test results. LIA follows the completion and testing of all other functional modules.
