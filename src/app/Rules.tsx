// The rules as the engine implements them (src/engine/game.ts).

export function Rules() {
  return (
    <div className="rules">
      <h3>Board and moves</h3>
      <ul>
        <li>Four armies sit around a cross-shaped board. Red moves first, then play goes clockwise: Blue, Yellow, Green.</li>
        <li>Pieces move as in ordinary chess. Pawns march toward the far side and capture diagonally forward. Castling works on both sides. There is no en passant.</li>
        <li>A pawn promotes on reaching the 8th rank from its own side, just past the middle of the board.</li>
        <li>Only opponents give check. If a move leaves someone’s king open, the next attacker may capture it.</li>
        <li>On your turn, if you have no legal move you are out: checkmated if you are in check, stalemated if not. Your pieces turn grey and stay as obstacles that anyone can take.</li>
      </ul>
      <h3>Free-for-all</h3>
      <ul>
        <li>Captures score: pawn 1, knight 3, bishop 3, rook 5, queen 9. A promoted piece is worth 1 and a grey piece 0.</li>
        <li>Checkmating or capturing a king scores 20. If several players give check, the one who moved last gets it.</li>
        <li>The game ends when one player is left, or when everyone still in agrees. With two left, a player 20 points ahead may end it.</li>
        <li>Highest score wins. On a tie, whoever stayed in longest.</li>
      </ul>
      <h3>2v2 teams</h3>
      <ul>
        <li>Red and Yellow play Blue and Green. Partners sit opposite, never check each other and can’t take each other’s pieces.</li>
        <li>The first checkmate, captured king or resignation decides the game. A stalemate, or all four agreeing, is a draw.</li>
      </ul>
      <h3>Online</h3>
      <ul>
        <li>If a player is disconnected for a minute on their own turn, the others can remove them.</li>
      </ul>
    </div>
  )
}
