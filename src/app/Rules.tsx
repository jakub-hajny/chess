// The rules as the engine implements them (src/engine/game.ts).

export function Rules() {
  return (
    <div className="rules">
      <h3>Board and moves</h3>
      <ul>
        <li>Four armies sit around a cross-shaped board. Red moves first, then play goes clockwise: Blue, Yellow, Green.</li>
        <li>Pieces move as in ordinary chess. Pawns march toward the far side and capture diagonally forward. Castling works on both sides. There is no en passant.</li>
        <li>A pawn promotes on reaching the 8th rank from its own side, just past the middle of the board. Your promotion row is tinted in your color.</li>
        <li>Only opponents give check. If a move leaves someone’s king open, the next attacker may capture it.</li>
        <li>On your turn, if you have no legal move you are out: checkmated if you are in check, stalemated if not. Your pieces turn grey and stay as obstacles that anyone can take.</li>
      </ul>
      <h3>Free-for-all</h3>
      <ul>
        <li>Captures score: pawn 1, knight 3, bishop 3, rook 5, queen 9. A promoted piece is worth 1 and a grey piece 0.</li>
        <li>Checkmating or capturing a king scores 20. If several players give check, the one who moved last gets it.</li>
        <li>The game ends when one player is left, or when everyone still in agrees. With two left, a player 20 points ahead may end it.</li>
        <li>Highest score wins. On a tie, whoever stayed in longest.</li>
        <li>If spawning is on, you can spend points on your turn to place a new queen, rook, bishop or knight on a free square in your first two rows. It counts as your move, and the price, set before the game, comes off your score.</li>
      </ul>
      <h3>2v2 teams</h3>
      <ul>
        <li>Red and Yellow play Blue and Green. Partners sit opposite, never check each other and can’t take each other’s pieces.</li>
        <li>The first checkmate, captured king, resignation or timeout decides the game. A stalemate, or all four agreeing, is a draw.</li>
      </ul>
      <h3>Clock and connection</h3>
      <ul>
        <li>With a clock, each player has their own time, which runs only on their turn. Some time controls add a few seconds after each move. Run out and you’re out, just as if you had resigned.</li>
        <li>While others move, you can line up your next move (a premove): pick a piece and a square, and it’s played the moment your turn comes, if it’s still allowed. A pawn premoved onto your promotion row becomes a queen. Press Esc or right-click the board to cancel.</li>
        <li>If a player is disconnected for a minute on their own turn, the others can remove them.</li>
      </ul>
    </div>
  )
}
