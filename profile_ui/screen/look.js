// Light first; the choice is kept in this browser. In the head, so the page never flashes in the other look.
{
  const root = document.documentElement, kept = () => { try { return localStorage.getItem("look"); } catch { return null; } };
  const wear = look => { root.dataset.look = look; };
  wear(kept() === "dark" ? "dark" : "light");
  document.addEventListener("DOMContentLoaded", () => {
    const b = document.getElementById("look"), say = () => { b.textContent = root.dataset.look === "dark" ? "Light look" : "Dark look"; };
    say();
    b.onclick = () => { wear(root.dataset.look === "dark" ? "light" : "dark"); say(); try { localStorage.setItem("look", root.dataset.look); } catch { /* this visit only */ } };
  });
}
