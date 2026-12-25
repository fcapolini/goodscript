// Allocation benchmark - binary trees
// Tests object allocation and reclamation while a long-lived tree stays reachable

class TreeNode {
  left: TreeNode | null = null;
  right: TreeNode | null = null;
}

function makeTree(depth: integer): TreeNode {
  const node = new TreeNode();
  if (depth > 0) {
    node.left = makeTree(depth - 1);
    node.right = makeTree(depth - 1);
  }
  return node;
}

function countNodes(node: TreeNode | null): integer {
  if (node === null) {
    return 0;
  }
  return 1 + countNodes(node.left) + countNodes(node.right);
}

function runBenchmark(): void {
  const startTotal: number = Date.now();

  const longLived = makeTree(16);
  let total: integer = 0;
  for (let i: integer = 0; i < 400; i = i + 1) {
    total = total + countNodes(makeTree(14));
  }
  console.log(`Short-lived nodes: ${total}`);
  console.log(`Long-lived nodes: ${countNodes(longLived)}`);

  const totalTime: number = Date.now() - startTotal;
  console.log(`Total time: ${totalTime}ms`);
}

runBenchmark();
