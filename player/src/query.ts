// 极简版 useQuery / useMutation，只实现 App.tsx 用到的那点接口，
// 免得独立版为了几个本地调用再拖一个 react-query。
import { useCallback, useEffect, useRef, useState } from "react";

type Listener = () => void;
const listeners = new Map<string, Set<Listener>>();

function subscribe(key: string, fn: Listener): () => void {
  let set = listeners.get(key);
  if (!set) {
    set = new Set();
    listeners.set(key, set);
  }
  set.add(fn);
  return () => set.delete(fn);
}

export function useQueryClient() {
  return {
    async invalidateQueries(opts: { queryKey: string[] }): Promise<void> {
      const key = opts.queryKey.join("/");
      listeners.get(key)?.forEach((fn) => fn());
    },
  };
}

export function useQuery<T>(opts: {
  queryKey: string[];
  queryFn: () => Promise<T>;
}): { data: T | undefined; isError: boolean } {
  const [data, setData] = useState<T | undefined>(undefined);
  const [isError, setIsError] = useState(false);
  const fnRef = useRef(opts.queryFn);
  fnRef.current = opts.queryFn;
  const key = opts.queryKey.join("/");

  const refetch = useCallback(() => {
    fnRef
      .current()
      .then((d) => {
        setData(d);
        setIsError(false);
      })
      .catch(() => setIsError(true));
  }, []);

  useEffect(() => {
    refetch();
    return subscribe(key, refetch);
  }, [key, refetch]);

  return { data, isError };
}

export function useMutation<TArgs, TData>(opts: {
  mutationFn: (args: TArgs) => Promise<TData>;
  onSuccess?: (data: TData) => void | Promise<void>;
  onError?: (e: unknown) => void;
}): { mutate: (args?: TArgs) => void; isPending: boolean } {
  const [isPending, setIsPending] = useState(false);
  const optsRef = useRef(opts);
  optsRef.current = opts;

  const mutate = useCallback((args?: TArgs) => {
    setIsPending(true);
    optsRef
      .current.mutationFn(args as TArgs)
      .then(async (data) => {
        await optsRef.current.onSuccess?.(data);
      })
      .catch((e: unknown) => optsRef.current.onError?.(e))
      .finally(() => setIsPending(false));
  }, []);

  return { mutate, isPending };
}
