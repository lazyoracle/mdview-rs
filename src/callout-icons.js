// Callout icons as SVG text (the renderer produces HTML strings, not React).
import { __iconNode as bug } from 'lucide-react/dist/esm/icons/bug.js';
import { __iconNode as check } from 'lucide-react/dist/esm/icons/check.js';
import { __iconNode as chevronDown } from 'lucide-react/dist/esm/icons/chevron-down.js';
import { __iconNode as circleCheck } from 'lucide-react/dist/esm/icons/circle-check.js';
import { __iconNode as circleHelp } from 'lucide-react/dist/esm/icons/circle-question-mark.js';
import { __iconNode as clipboardList } from 'lucide-react/dist/esm/icons/clipboard-list.js';
import { __iconNode as info } from 'lucide-react/dist/esm/icons/info.js';
import { __iconNode as lightbulb } from 'lucide-react/dist/esm/icons/lightbulb.js';
import { __iconNode as list } from 'lucide-react/dist/esm/icons/list.js';
import { __iconNode as messageSquareWarning } from 'lucide-react/dist/esm/icons/message-square-warning.js';
import { __iconNode as octagonAlert } from 'lucide-react/dist/esm/icons/octagon-alert.js';
import { __iconNode as pencil } from 'lucide-react/dist/esm/icons/pencil.js';
import { __iconNode as quote } from 'lucide-react/dist/esm/icons/quote.js';
import { __iconNode as triangleAlert } from 'lucide-react/dist/esm/icons/triangle-alert.js';
import { __iconNode as x } from 'lucide-react/dist/esm/icons/x.js';
import { __iconNode as zap } from 'lucide-react/dist/esm/icons/zap.js';

const ICONS = {
  note: pencil,
  abstract: clipboardList,
  info,
  todo: circleCheck,
  tip: lightbulb,
  important: messageSquareWarning,
  warning: triangleAlert,
  caution: octagonAlert,
  success: check,
  question: circleHelp,
  failure: x,
  danger: zap,
  bug,
  example: list,
  quote,
  fold: chevronDown
};

const attributes = (props) =>
  Object.entries(props)
    .filter(([name]) => name !== 'key')
    .map(([name, value]) => `${name}="${value}"`)
    .join(' ');

export function iconSvg(name, className) {
  const shapes = ICONS[name].map(([tag, props]) => `<${tag} ${attributes(props)}/>`).join('');
  return (
    `<svg class="${className}" xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" ` +
    `fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ` +
    `aria-hidden="true">${shapes}</svg>`
  );
}
