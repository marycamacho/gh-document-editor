import { documentRoutes } from "./documents";
import { repositoryRoutes } from "./repositories";
import { handleRequest, type Route } from "./router";
import { signInRoutes } from "./sign-in-routes";

export { Session } from "./session";
export { SignInAttempt } from "./sign-in-attempt";

const routes: readonly Route[] = [...signInRoutes, ...repositoryRoutes, ...documentRoutes];

export default {
  fetch: (request, env) => handleRequest(routes, request, env),
} satisfies ExportedHandler<Env>;
