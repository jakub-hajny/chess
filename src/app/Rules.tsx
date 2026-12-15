// The rules as the engine implements them (src/engine/game.ts).

export function Rules() {
  return (
    <div className="rules">
      <section>
        <h3>Four players</h3>
        <ul>
          <li>Four armies sit around a cross-shaped board. Red moves first, then play goes clockwise: Blue, Yellow, Green.</li>
          <li>Pieces move as in ordinary chess. Pawns march toward the far side and capture diagonally forward. Castling works on both sides. There is no en passant.</li>
          <li>A pawn promotes on reaching the 8th rank from its own side, just past the middle of the board. Your promotion row is tinted in your color.</li>
          <li>Only opponents give check. If a move leaves someone’s king open, the next attacker may capture it.</li>
          <li>On your turn, if you have no legal move you are out: checkmated if you are in check, stalemated if not. Your pieces turn grey and stay as obstacles that anyone can take.</li>
        </ul>
      </section>
      <section>
        <h3>Free-for-all</h3>
        <ul>
          <li>For four players on the cross board, or three on the six-sided board.</li>
          <li>Captures score: pawn 1, knight 3, bishop 3, rook 5, queen 9. A promoted piece is worth 1 and a grey piece 0.</li>
          <li>Checkmating or capturing a king scores 20. If several players give check, the one who moved last gets it.</li>
          <li>The game ends when one player is left, or when everyone still in agrees. With two left, a player 20 points ahead may end it.</li>
          <li>Highest score wins. On a tie, whoever stayed in longest.</li>
          <li>If spawning is on, you can spend points on your turn to place a new queen, rook, bishop or knight on a free square in your first two rows. It counts as your move, and the price, set before the game, comes off your score.</li>
        </ul>
      </section>
      <section>
        <h3>2v2 teams</h3>
        <ul>
          <li>Red and Yellow play Blue and Green. Partners sit opposite, never check each other and can’t take each other’s pieces.</li>
          <li>The first checkmate, captured king, resignation or timeout decides the game. A stalemate, or all four agreeing, is a draw.</li>
        </ul>
      </section>
      <section>
        <h3>1v1</h3>
        <ul>
          <li>Ordinary chess: white moves first, with castling, en passant and promotion as usual.</li>
          <li>Checkmate wins. It’s a draw on stalemate, when the same position comes up a third time, after fifty moves each without a capture or a pawn move, or when neither side has enough pieces left to checkmate.</li>
          <li>Run out of time and you lose, unless your opponent has only their king left: then it’s a draw.</li>
        </ul>
      </section>
      <section>
        <h3>3 players</h3>
        <ul>
          <li>Three armies sit on every other side of a six-sided board, each on its own third: four rows of eight, set out like half an ordinary board. Red moves first, then play goes clockwise: Blue, Yellow.</li>
          <li>Files and diagonals run on through the middle into the other thirds. Where six squares meet at the centre point, a diagonal splits in two, onto both squares of its own shade, and a bishop or queen may take either branch. A king there can step onto those two squares, but not onto the one straight across. Near the middle a knight can have more than eight moves.</li>
          <li>Pawns head for the middle, then on into another player’s third, and promote on reaching that player’s back row, which is tinted for you. There is no en passant.</li>
          <li>Otherwise it plays like free-for-all: points, checkmate and stalemate knock you out, and the highest score wins.</li>
        </ul>
      </section>
      <section>
        <h3>Clock and connection</h3>
        <ul>
          <li>With a clock, each player has their own time, which runs only on their turn. Some time controls add a few seconds after each move. Run out and you’re out, just as if you had resigned.</li>
          <li>While others move, you can line up your next move (a premove): pick a piece and a square, and it’s played the moment your turn comes, if it’s still allowed. A pawn premoved onto your promotion row becomes a queen. Press Esc or right-click the board to cancel.</li>
          <li>If a player is disconnected for a minute on their own turn, the others can remove them.</li>
        </ul>
      </section>
    </div>
  )
}
