// Adapted from the tab click animation in Motion.by.Huzeku / Awesome Mobile Taskbars.
export function replayAnimation(element, className = "is-bouncing") {
  if (!element) return;
  element.classList.remove(className);
  void element.offsetWidth;
  element.classList.add(className);
  window.setTimeout(() => element.classList.remove(className), 700);
}