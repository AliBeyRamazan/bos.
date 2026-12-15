// The demo's passwords: bcryptjs on the page's own thread (no worker threads in the browser).
import bcrypt from 'bcryptjs';

export const PASSWORD_COST = 10;
export const hashPassword = (password: string, cost = PASSWORD_COST) => bcrypt.hash(password, cost);
export const checkPassword = (password: string, hash: string) => bcrypt.compare(password, hash);
