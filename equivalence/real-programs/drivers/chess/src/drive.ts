import { Chess } from './chess';
const chess = new Chess();
for (const m of ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O']) console.log(chess.move(m).san, chess.turn());
console.log(chess.fen()); console.log(chess.ascii()); console.log(chess.moves()); console.log(chess.pgn());
console.log(chess.isCheck(), chess.isCheckmate(), chess.isGameOver(), chess.history());
const mate = new Chess('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3');
console.log(mate.isCheckmate(), mate.moves().length);
const p = new Chess(); console.log(p.perft(3));
