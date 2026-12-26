import Dictionary from './src/lib/Dictionary'; import LinkedList from './src/lib/LinkedList'; import PriorityQueue from './src/lib/PriorityQueue'; import BSTree from './src/lib/BSTree'; import Bag from './src/lib/Bag'; import Set from './src/lib/Set'; import Stack from './src/lib/Stack';
const d = new Dictionary<string, number>(); d.setValue('a', 1); d.setValue('b', 2); d.remove('a'); console.log(d.keys(), d.values(), d.size(), d.getValue('b'), d.toString());
const l = new LinkedList<number>(); l.add(1); l.add(2); l.add(9, 1); l.reverse(); console.log(l.toArray(), l.indexOf(9), l.first(), l.last());
const q = new PriorityQueue<number>((a, b) => a - b); [3, 1, 2].forEach(x => q.enqueue(x)); console.log(q.dequeue(), q.peek(), q.size());
const t = new BSTree<number>(); [5, 2, 8, 1].forEach(x => t.add(x)); console.log(t.toArray(), t.height(), t.minimum(), t.contains(8));
const b = new Bag<string>(); b.add('x', 2); b.add('y'); console.log(b.count('x'), b.toArray());
const s = new Set<number>(); s.add(1); s.add(2); s.add(1); console.log(s.size(), s.toArray());
const k = new Stack<number>(); k.push(1); k.push(2); console.log(k.pop(), k.peek());
