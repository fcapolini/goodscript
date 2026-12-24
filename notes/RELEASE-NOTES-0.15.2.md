# GoodScript 0.15.2

## Fixed

In a native build (`--gsTarget cpp`), these were accepted and then failed in the C++ compiler:

- `strings.raw` inside a template tag of your own, including `const { raw } = strings`
- `String.raw` called as a function, as in `String.raw(strings, ...values)` or
  `String.raw({ raw: ['a', 'b'] }, x)`

Both now behave as they do in JavaScript. Two related differences are fixed too: a missing array
element inside `String.raw` reads as `undefined`, and the raw text of a template in a file with
Windows line endings has `\n` line endings.

In a native build, an HTTP request that ran out of time was now and then reported as a network
error (`TypeError: fetch failed`) instead of a timeout.

`gsc` refuses, with a message, a few rarer forms of `String.raw`: a `raw` that is a string rather
than an array, and spreading anything but an array or a tuple of fixed length into it.
