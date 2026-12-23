declare namespace App {
  interface Locals {
    /**
     * Whether the owner reads this page. src/middleware.ts sets it from the
     * access rules: a page reads this, never the cookie. On /connexion it is
     * always false, because the rules don't check the session there.
     */
    signedIn: boolean;
  }
}
