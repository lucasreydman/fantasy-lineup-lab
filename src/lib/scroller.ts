/** The installed app on a phone or tablet: the window stands still and the page scrolls inside it (`data-frame`, set in index.html). */
export const framed = () => 'frame' in document.documentElement.dataset

/** What scrolls the page: its own part of the screen in the installed app, the window anywhere else. */
export const page = (): Element => (framed() && document.querySelector('.page')) || document.scrollingElement || document.documentElement
