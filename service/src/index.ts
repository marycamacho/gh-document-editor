import { documentRoutes } from "./documents";
import { editingRoutes } from "./editing";
import { organizeRoutes } from "./organize";
import { publishRoutes } from "./publish";
import { repositoryRoutes } from "./repositories";
import { handleRequest, type Route } from "./router";
import { signInRoutes } from "./sign-in-routes";

export { Editing } from "./editing";
export { Session } from "./session";
export { SignInAttempt } from "./sign-in-attempt";

const routes: readonly Route[] = [
  ...signInRoutes,
  ...repositoryRoutes,
  ...documentRoutes,
  ...editingRoutes,
  ...publishRoutes,
  ...organizeRoutes,
];

export default {
  fetch(request, env, context) {
    const response = handleRequest(routes, request, env);
    // Finish even if the person's connection drops, so a publish is not left
    // halfway with its temporary branch still there.
    context.waitUntil(response);
    return response;
  },
} satisfies ExportedHandler<Env>;
