// Child-process fixtures must never read the developer's .env files.
export default { config: () => ({ parsed: {} }) };
