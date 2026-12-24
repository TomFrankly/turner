---
title: A Clock for the Tide
subtitle: Workshop notes on a dial with one hand
author: Ambrose Quillon
date: 2026-04-05
category: Workshop
icon: ⚙️
cover: images/york-harbor.webp
---

The harbour at Skerry Quay has a clock that is right twice a day and a tide that is late every day. This is an account of building the second kind of clock: one dial, one hand, and no numbers but the hours to and from high water. It has hung outside the net loft since February. Nobody has asked me what the time is since then, which I count as a success.

I write it down because I made nearly every mistake there is to make, and the next person may as well start where I left off.

# What the sea is doing

The moon pulls the sea into two shallow heaps, one beneath her and one on the far side of the world, and we are carried round through both. If the moon stood still there would be a high tide every twelve hours. She does not. She moves on, and we need a little longer each day to catch up with her, so that high water comes round every _twelve hours and twenty-five minutes_, more or less.

That interval has a proper name, the principal lunar semidiurnal period. It is written M₂, and it is known a good deal better than I need to know it:

$$
T = \frac{24}{1.9322736} = 12.4206 \text{ hours}
$$

A hand that goes round once in that time, set right on one high water, will point to _High_ at the next one, and the next. It will not be perfect. The sun pulls as well, and at the quarters of the moon the two of them quarrel; in a narrow harbour the shape of the bottom has opinions too. Over a month the hand is seldom more than half an hour from the truth, and it always comes back.

> [!NOTE]
> This works where there are two equal tides a day, as there are here. Some coasts have only one, and some have two that do not match. If yours is one of those, you want a table and not a clock.

## A table to start from

I wrote down high water for a week by looking at the quay steps, to be sure of the principle before I cut any brass.

| Day       | First high | Later by | Second high | Height, steps |
| --------- | ---------: | -------: | ----------: | :-----------: |
| Monday    |       5.10 |        — |       17.35 |       9       |
| Tuesday   |       6.01 |       51 |       18.26 |      10       |
| Wednesday |       6.50 |       49 |       19.14 |      11       |
| Thursday  |       7.39 |       49 |       20.03 |      11       |
| Friday    |       8.28 |       49 |       20.54 |      10       |
| Saturday  |       9.20 |       52 |       21.47 |       9       |

Fifty minutes a day, near enough. The sea was within a step of where it ought to be, and so, for once, was I.

![Two days of tides at Skerry Quay. Each high water is about 25 minutes later by the clock than the one before.](images/tide-curve.webp)

# What drives the hand

There are two honest ways to do it.

**With gears.** Take an ordinary clock movement, whose hour hand goes round in 12 hours, and slow it down by the ratio of the two periods:

$$
\frac{12.4206}{12} = 1.03505
$$

You want a pair of wheels whose teeth stand in that proportion. Going through the possibilities by hand is a pleasant way to spend a wet evening:

| Wheels  |  Ratio  | Error, minutes a tide |
| ------- | :-----: | --------------------: |
| 29 : 28 | 1.03571 |                  +0.5 |
| 30 : 29 | 1.03448 |                  −0.4 |
| 59 : 57 | 1.03509 |                 +0.03 |

Fifty-nine to fifty-seven is as good as anybody could wish. I cut the pair twice. The first time I had cut fifty-eight.

**With a motor and a counter.** This is the way I went in the end, because the salt got into the wheels. A small stepping motor takes 2,048 steps to turn once. The hand must therefore move one step in every

$$
\frac{12.4206 \times 3600}{2048} = 21.833 \text{ seconds}
$$

and there the trouble starts.

## The mistake worth making

My first program waited twenty-two seconds between steps. What is a sixth of a second? It is a sixth of a second two thousand and forty-eight times, which comes to nearly six minutes a tide, or eleven minutes a day. In a week the clock had fallen more than an hour behind the sea, and Bram Sallow had put his boat on the hard.

> [!WARNING]
> Never add up rounded intervals. Work out where the hand _ought to be_ from the time that has gone by since a known high water, and move it there.

This is the whole of the program that runs it now:

```python
from time import sleep, time

# Seconds from one high water to the next
TIDE = 24 * 3600 / 1.9322736
# Steps that turn the hand once
STEPS = 2048
# A high water that I saw myself
KNOWN = 1770000000

def wanted(now):
    return round((now - KNOWN) / TIDE * STEPS)

# The hand has been set by eye
taken = wanted(time())
while True:
    while taken < wanted(time()):
        step_forward()
        taken += 1
    sleep(1)
```

It has two virtues. An error in one step is mended by the next, and after a power cut it is enough to put the hand right by eye and switch it on again.

# The dial

The dial is a disc of larch, two feet across and an inch and a half thick, sawn from the end of a mooring post that had already had eighty years of the harbour and was not going to be surprised by any more.

![The dial. High water is at the top and low water at the foot; the hand always goes the way of the sun.](images/tide-dial.webp)

I marked it out as follows.

1. Find the centre, and drill it before you do anything else.
2. Divide the edge into **twelve and a bit**. This cannot be done with compasses. Divide the circumference by 12.42 and walk a strip of paper round.
3. Leave the _bit_ at the foot, on either side of low water, where nobody looks closely.
4. Cut the letters with a chisel, never a router. A router gives you the same letter each time, and people can tell.
5. Three coats of oil, a week between each.

> [!TIP]
> Paint the hand red. I tried it in brass, which was handsome, and invisible from the slip in any sort of sun.

## What it says

Going up the left-hand side it reads _Flood_, with the hours still to run to high water: 5, 4, 3, 2, 1. Going down on the right it reads _Ebb_, with the hours that have gone. At the foot there are two small fish, who are there because I had spoilt the wood at that place.

# Setting it, and leaving it

Wait for a day near full or new moon, when sun and moon pull together and the clock is at its most truthful. Stand at the quay steps. When the weed stops lifting and lies slack, and a scrap of cork does not know which way to go, that is high water. Call out. Somebody in the loft puts the hand straight up.

After that you leave it alone. I put it right twice a year, by five minutes or so, more for the company than for the clock.

## Parts

- [x] Stepping motor, geared, and the board that drives it
- [x] A small computer of the sort that children are given
- [x] Larch, one disc
- [x] Brass tube, for the arbor
- [x] Sheet copper, for the hand
- [x] A biscuit tin, to keep the weather out of all this
- [ ] A better biscuit tin

## Questions I have been asked

**Does it tell you how high the tide will be?** No. For that, look at the moon.

**Why not just look at the sea?** From the loft you cannot see it. From everywhere else, you are quite right.

**Could you make one for my kitchen?** I have made three. They all hang where there is no sea at all, and the people who have them tell me that they look at them every day.
