# GoodScript 0.15.1

## Fixed

A JavaScript build (`gsc` without `--gsTarget cpp`) reported type errors on correct programs that
narrow a union by one of its fields, such as the result of `Http.tryFetch`:

```ts
const reply = await Http.tryFetch(url);
if (!reply.success) {
  console.log(reply.error); // TS2339: Property 'error' does not exist
}
```

Strict null checks are now on for both targets, as they already were for native builds.

## May affect existing programs

A JavaScript build can now report that a value is possibly `null` or `undefined` where 0.15.0 said
nothing. Native builds already reported these. Test the value before using it.
