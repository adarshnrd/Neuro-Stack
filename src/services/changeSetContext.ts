import { AsyncLocalStorage } from 'async_hooks';

/**
 * Stores the active changeSetId for the current asynchronous execution context.
 * Enables LangChain tools and services to access the pending changeset without
 * explicitly threading the ID through every function parameter.
 */
export const changeSetContext = new AsyncLocalStorage<string>();
