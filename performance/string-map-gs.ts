// String-keyed map churn benchmark
// Tests short-lived strings: build a key and a value, then overwrite an entry

function runBenchmark(): void {
  const startTotal: number = Date.now();

  const words = new Map<string, string>();
  for (let i: integer = 0; i < 1000000; i = i + 1) {
    words.set(`k${i % 1000}`, `value number ${i}`);
  }
  console.log(`Entries: ${words.size}`);
  console.log(`Last: ${words.get("k999")!}`);

  const totalTime: number = Date.now() - startTotal;
  console.log(`Total time: ${totalTime}ms`);
}

runBenchmark();
