import { repositoryRoutes } from "./repositories";
import { handleRequest, type Route } from "./router";
import { signInRoutes } from "./sign-in-routes";

export { Session } from "./session";
export { SignInAttempt } from "./sign-in-attempt";

const routes: readonly Route[] = [...signInRoutes, ...repositoryRoutes];

export default {
  fetch: (request, env) => handleRequest(routes, request, env),
} satisfies ExportedHandler<Env>;
