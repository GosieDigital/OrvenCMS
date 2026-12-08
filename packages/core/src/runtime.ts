import type { Logger } from '@orven/logger';
import { ConfigurationError, InvalidStateError } from './errors.js';

/**
 * A module is the unit of composition of the OrvenCMS modular monolith.
 * Packages (database, HTTP server, plugins, …) contribute modules; the runtime
 * starts them in dependency order and stops them in reverse order.
 */
export interface OrvenModule {
  readonly name: string;
  /** Names of modules that must be started before this one. */
  readonly dependsOn?: readonly string[];
  start?(context: ModuleContext): void | Promise<void>;
  stop?(context: ModuleContext): void | Promise<void>;
}

export interface ModuleContext {
  logger: Logger;
}

export type RuntimeState = 'idle' | 'starting' | 'running' | 'stopping' | 'stopped' | 'failed';

export interface OrvenRuntime {
  readonly state: RuntimeState;
  /** Module names in start order. */
  readonly moduleOrder: readonly string[];
  start(): Promise<void>;
  stop(): Promise<void>;
}

export interface CreateRuntimeOptions {
  modules: readonly OrvenModule[];
  logger: Logger;
}

/** Orders modules so that every module comes after its dependencies. */
export function sortModules(modules: readonly OrvenModule[]): OrvenModule[] {
  const byName = new Map<string, OrvenModule>();
  for (const module of modules) {
    if (byName.has(module.name)) {
      throw new ConfigurationError(`Module "${module.name}" is registered more than once`);
    }
    byName.set(module.name, module);
  }

  const ordered: OrvenModule[] = [];
  const state = new Map<string, 'visiting' | 'done'>();

  const visit = (module: OrvenModule, path: string[]): void => {
    const current = state.get(module.name);
    if (current === 'done') return;
    if (current === 'visiting') {
      throw new ConfigurationError(
        `Circular module dependency: ${[...path, module.name].join(' -> ')}`,
      );
    }
    state.set(module.name, 'visiting');
    for (const dependencyName of module.dependsOn ?? []) {
      const dependency = byName.get(dependencyName);
      if (!dependency) {
        throw new ConfigurationError(
          `Module "${module.name}" depends on unknown module "${dependencyName}"`,
        );
      }
      visit(dependency, [...path, module.name]);
    }
    state.set(module.name, 'done');
    ordered.push(module);
  };

  for (const module of modules) visit(module, []);
  return ordered;
}

export function createRuntime(options: CreateRuntimeOptions): OrvenRuntime {
  const ordered = sortModules(options.modules);
  const logger = options.logger.child({ component: 'runtime' });
  const started: OrvenModule[] = [];
  let state: RuntimeState = 'idle';

  const contextFor = (module: OrvenModule): ModuleContext => ({
    logger: options.logger.child({ module: module.name }),
  });

  const stopStarted = async (): Promise<unknown[]> => {
    const errors: unknown[] = [];
    while (started.length > 0) {
      const module = started.pop();
      if (!module?.stop) continue;
      try {
        await module.stop(contextFor(module));
        logger.debug('Module stopped', { module: module.name });
      } catch (error) {
        errors.push(error);
        logger.error('Module failed to stop', { module: module.name, err: error });
      }
    }
    return errors;
  };

  return {
    get state() {
      return state;
    },
    moduleOrder: ordered.map((module) => module.name),
    async start() {
      if (state !== 'idle')
        throw new InvalidStateError(`Runtime cannot start from state "${state}"`);
      state = 'starting';
      for (const module of ordered) {
        try {
          await module.start?.(contextFor(module));
          started.push(module);
          logger.debug('Module started', { module: module.name });
        } catch (error) {
          state = 'failed';
          logger.error('Module failed to start; rolling back', { module: module.name, err: error });
          await stopStarted();
          throw error;
        }
      }
      state = 'running';
      logger.info('Runtime started', { modules: ordered.map((module) => module.name) });
    },
    async stop() {
      if (state !== 'running')
        throw new InvalidStateError(`Runtime cannot stop from state "${state}"`);
      state = 'stopping';
      const errors = await stopStarted();
      state = 'stopped';
      if (errors.length > 0) {
        throw new AggregateError(errors, 'One or more modules failed to stop');
      }
      logger.info('Runtime stopped');
    },
  };
}
