declare const __SINGLE__: boolean;
declare module '*.css';
declare module '@fontsource-variable/literata/wght.css';
declare module '@fontsource-variable/literata/wght-italic.css';
declare module '@fontsource-variable/golos-text';
declare module '*.epub?url' { const url: string; export default url; }
declare module '*.bin?url' { const url: string; export default url; }
declare module '*.jpg' { const url: string; export default url; }
declare module '*?worker&inline' { const W: new () => Worker; export default W; }
